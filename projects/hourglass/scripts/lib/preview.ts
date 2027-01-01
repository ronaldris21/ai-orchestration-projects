// `pnpm pipeline preview` and `preview --stop`: a throwaway server and database per (worktree, branch), with a pidfile
// that records exactly which processes were started so that `--stop` signals only those, after checking each one's
// start time and command line against `ps`. A pid that is gone, reused or unreadable never gets a signal.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { needsBuild } from "./build-stamp";
import { isShuttingDown, killGroupOnCleanup, registerCleanup } from "./cleanup";
import { createMigratedThrowawayDb, sweepOrphanDbs, THROWAWAY_NAME } from "./db";
import { PROJECT_ROOT, maskSecrets } from "./env";
import { LockBusyError, withLock } from "./lock";
import { PREVIEW_PORTS, somethingListens } from "./ports";
import { HOST, type Ident, type Liveness, liveness, readIdent } from "./proc";
import { startStandalone } from "./server";

const IdentSchema = z.object({ pid: z.number().int().gt(1), start: z.string().length(24), command: z.string().min(1) });

export const PreviewRecord = z.object({
  v: z.literal(1),
  branch: z.string().min(1),
  worktree: z.string().min(1),
  host: z.string().min(1),
  startedBy: z.enum(["agent", "human"]),
  phase: z.enum(["building", "starting", "ready"]),
  supervisor: IdentSchema,
  server: IdentSchema.optional(),
  port: z.number().int().min(PREVIEW_PORTS.from).max(PREVIEW_PORTS.to).optional(),
  url: z.string().optional(),
  db: z.string().regex(THROWAWAY_NAME).optional(),
  createdAt: z.string(),
});
export type PreviewRecord = z.infer<typeof PreviewRecord>;

export const previewStatePath = (root: string, branch: string) => join(root, ".ai-setup", ".state", "preview", `${encodeURIComponent(branch)}.json`);

export function currentBranch(root: string): string {
  return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
}

export function validBranchName(branch: string): boolean {
  if (branch === "HEAD") return true;
  if (branch.length === 0 || branch.length > 250 || branch.startsWith("-") || branch.includes("@{")) return false;
  const check = spawnSync("git", ["check-ref-format", "--branch", branch], { encoding: "utf8" });
  return check.status === 0 && check.stdout.trim() === branch;
}

export type Caller = { worktree: string; host: string; isAgent: boolean };
export type StopDecision =
  | { kind: "none" }
  | { kind: "stale" }
  | { kind: "refuse"; reason: string }
  | { kind: "signal-supervisor" }
  | { kind: "stop-server" };

export function decideStop(rec: PreviewRecord | null, caller: Caller, live: { supervisor: Liveness; server: Liveness | null }): StopDecision {
  if (!rec) return { kind: "none" };
  if (rec.worktree !== caller.worktree || rec.host !== caller.host) return { kind: "refuse", reason: "recorded for another worktree or host" };
  for (const [what, state, ident] of [["supervisor", live.supervisor, rec.supervisor], ["server", live.server, rec.server]] as const) {
    if (state === "unknown") return { kind: "refuse", reason: `cannot verify ${what} pid ${ident?.pid}` };
  }
  const running = live.supervisor === "ours" || live.server === "ours";
  if (rec.startedBy === "human" && caller.isAgent && running) {
    return { kind: "refuse", reason: "started by the owner; stop it with Ctrl-C in its terminal" };
  }
  if (live.supervisor === "ours") return { kind: "signal-supervisor" };
  if (live.server === "ours") return { kind: "stop-server" };
  return { kind: "stale" };
}

const isAgentEnv = () => (process.env.CLAUDECODE ?? "") !== "";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isErrno = (err: unknown, code: string) => (err as NodeJS.ErrnoException).code === code;

function readRecord(path: string): PreviewRecord | null | "corrupt" {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    if (isErrno(err, "ENOENT")) return null;
    throw err;
  }
  try {
    const parsed = PreviewRecord.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : "corrupt";
  } catch {
    return "corrupt";
  }
}

function unlinkQuiet(path: string) {
  try {
    unlinkSync(path);
  } catch (err) {
    if (!isErrno(err, "ENOENT")) throw err;
  }
}

function replaceRecord(path: string, rec: PreviewRecord) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 });
  renameSync(tmp, path);
}

function createRecord(path: string, rec: PreviewRecord): boolean {
  mkdirSync(join(path, ".."), { recursive: true });
  const tmp = `${path}.${process.pid}.new`;
  writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 });
  try {
    linkSync(tmp, path);
    return true;
  } catch (err) {
    if (isErrno(err, "EEXIST")) return false;
    throw err;
  } finally {
    unlinkQuiet(tmp);
  }
}

const sameProcess = (a: Ident, b: Ident) => a.pid === b.pid && a.start === b.start;

function removeIfMine(path: string, supervisor: Ident): boolean {
  const rec = readRecord(path);
  if (!rec || rec === "corrupt" || !sameProcess(rec.supervisor, supervisor)) return false;
  unlinkQuiet(path);
  return true;
}

type Claim = { ok: true } | { ok: false; existing: PreviewRecord | null };

function claimPidfile(path: string, rec: PreviewRecord): Claim {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (createRecord(path, rec)) return { ok: true };
    const existing = readRecord(path);
    if (existing && existing !== "corrupt") {
      const states = [liveness(existing.supervisor), existing.server ? liveness(existing.server) : "gone"];
      if (states.some((s) => s === "ours" || s === "unknown")) return { ok: false, existing };
    }
    unlinkQuiet(path);
  }
  return { ok: false, existing: null };
}

function build(root: string, quiet: boolean): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn("pnpm", ["run", "build"], { cwd: root, stdio: quiet ? "ignore" : "inherit", detached: true });
    killGroupOnCleanup(child, 10_000);
    child.once("error", () => resolve(1));
    child.once("close", (code) => resolve(code ?? 1));
  });
}

const untilExit = () => new Promise<never>(() => {});

export type RunPreviewOptions = { root?: string; branch?: string; build?: boolean; serverScript?: string; quiet?: boolean };

export async function runPreview(opts: RunPreviewOptions = {}): Promise<number> {
  const root = realpathSync(opts.root ?? PROJECT_ROOT);
  const branch = opts.branch ?? currentBranch(root);
  const path = previewStatePath(root, branch);
  const self = readIdent(process.pid);
  if (typeof self !== "object" || self === null) throw new Error("cannot read this process's identity from ps");
  let rec: PreviewRecord = {
    v: 1, branch, worktree: root, host: HOST, startedBy: isAgentEnv() ? "agent" : "human",
    phase: "building", supervisor: self, createdAt: new Date().toISOString(),
  };
  const claim = claimPidfile(path, rec);
  if (!claim.ok) {
    const other = claim.existing;
    console.error(
      other
        ? `a preview for ${branch} is already running${other.url ? ` at ${other.url}` : ""} (pid ${other.supervisor.pid}, ${other.phase}); stop it with: pnpm run pipeline preview --stop`
        : `could not claim ${path}`,
    );
    return 1;
  }
  registerCleanup(() => {
    if (removeIfMine(path, self)) console.log("preview stopped: cleaned up");
  });
  const update = (patch: Partial<PreviewRecord>) => {
    rec = { ...rec, ...patch };
    replaceRecord(path, rec);
  };
  try {
    if (opts.build !== false && needsBuild(root)) {
      const code = await build(root, opts.quiet ?? false);
      if (code !== 0) {
        console.error(`preview stopped: build failed (exit ${code})`);
        return code;
      }
    }
    const db = await createMigratedThrowawayDb("preview", { worktree: root, branch });
    try {
      update({ phase: "starting", db: db.name });
      const server = await startStandalone({ databaseUrl: db.appUrl, appEnv: "preview", rateLimitProfile: "e2e", quiet: opts.quiet, script: opts.serverScript });
      const ident = server.child.pid === undefined ? null : readIdent(server.child.pid);
      if (typeof ident !== "object" || ident === null) throw new Error("cannot read the preview server's identity from ps");
      update({ phase: "ready", server: ident, port: server.port, url: server.url });
      console.log(`\npreview ready: ${server.url}  (database ${db.name}; Ctrl-C stops the server and drops the database)`);
      console.log("stop it with: pnpm run pipeline preview --stop");
      if (server.child.exitCode === null && server.child.signalCode === null) {
        await new Promise<void>((resolve) => server.child.once("exit", () => resolve()));
      }
      console.error("preview stopped: server exited");
      return 1;
    } finally {
      await db.drop();
    }
  } finally {
    removeIfMine(path, self);
    if (isShuttingDown()) await untilExit();
  }
}

type PidState = { supervisor: Liveness; server: Liveness | null };

const safeToSignal = (pid: number) => pid > 1 && pid !== process.pid && pid !== process.ppid;

function signalIfOurs(ident: Ident, signal: NodeJS.Signals): boolean {
  if (!safeToSignal(ident.pid) || liveness(ident) !== "ours") return false;
  try {
    process.kill(ident.pid, signal);
    return true;
  } catch (err) {
    if (isErrno(err, "ESRCH")) return false;
    throw err;
  }
}

async function waitUntilNotOurs(ident: Ident, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (liveness(ident) === "ours") {
    if (Date.now() >= deadline) return false;
    await sleep(200);
  }
  return true;
}

async function terminate(ident: Ident, termMs: number, killMs: number): Promise<void> {
  if (!signalIfOurs(ident, "SIGTERM")) return;
  if (await waitUntilNotOurs(ident, termMs)) return;
  if (signalIfOurs(ident, "SIGKILL")) await waitUntilNotOurs(ident, killMs);
}

async function withLockRetry<T>(name: string, totalMs: number, fn: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + totalMs;
  for (;;) {
    try {
      return await withLock(name, fn);
    } catch (err) {
      if (!(err instanceof LockBusyError) || Date.now() >= deadline) throw err;
      await sleep(1000);
    }
  }
}

function otherPreviews(root: string, branch: string): string[] {
  const dir = join(previewStatePath(root, branch), "..");
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => readRecord(join(dir, f)))
      .flatMap((r) => (r && r !== "corrupt" && r.branch !== branch && liveness(r.supervisor) === "ours" ? [r.branch] : []));
  } catch {
    return [];
  }
}

const SWEEP_LOCK = "testing-db-sweep";

export type StopPreviewOptions = { root?: string; branch?: string; isAgent?: boolean; log?: (line: string) => void; sweepLock?: string };

export async function stopPreview(opts: StopPreviewOptions = {}): Promise<number> {
  const root = realpathSync(opts.root ?? PROJECT_ROOT);
  const branch = opts.branch ?? currentBranch(root);
  const log = opts.log ?? ((line: string) => console.log(line));
  const path = previewStatePath(root, branch);
  const read = readRecord(path);
  if (read === "corrupt") {
    unlinkQuiet(path);
    log(`preview --stop ${branch}: the pidfile was unreadable and has been removed; nothing to signal`);
  }
  const rec = read === "corrupt" ? null : read;
  const live: PidState = { supervisor: rec ? liveness(rec.supervisor) : "gone", server: rec?.server ? liveness(rec.server) : null };
  const decision = decideStop(rec, { worktree: root, host: HOST, isAgent: opts.isAgent ?? isAgentEnv() }, live);
  if (decision.kind === "refuse") {
    log(`preview --stop ${branch}: refused, ${decision.reason}`);
    return 1;
  }
  const notes: string[] = [];
  if (decision.kind === "none") {
    const others = otherPreviews(root, branch);
    log(`preview --stop ${branch}: no preview recorded${others.length ? ` (running here: ${others.join(", ")}; pass the branch)` : ""}`);
  }
  if (decision.kind === "stale") notes.push("stale pidfile, nothing to signal");
  if (rec && decision.kind === "signal-supervisor") {
    await terminate(rec.supervisor, 30_000, 10_000);
    notes.push(`stopped supervisor pid ${rec.supervisor.pid}`);
  }
  let serverLeft = false;
  if (rec?.server && (decision.kind === "signal-supervisor" || decision.kind === "stop-server")) {
    await terminate(rec.server, 5_000, 10_000);
    serverLeft = liveness(rec.server) === "ours";
    notes.push(serverLeft ? `server pid ${rec.server.pid} still running` : `server pid ${rec.server.pid} stopped`);
  }
  let kept: { name: string; reason: string }[] = [];
  let dropped: string[] = [];
  try {
    const sweep = () =>
      withLockRetry(opts.sweepLock ?? SWEEP_LOCK, 60_000, () =>
        sweepOrphanDbs({ maxAgeMs: -1, match: (o) => o?.host === HOST && o.worktree === root && o.branch === branch }),
      );
    ({ dropped, kept } = await sweep());
    // The server is gone but its Postgres backend learns that only when it next reads the socket: wait for the connection to close.
    const closeDeadline = Date.now() + 30_000;
    while (rec && !serverLeft && kept.some((k) => k.reason.startsWith("in use")) && Date.now() < closeDeadline) {
      await sleep(200);
      const again = await sweep();
      dropped = [...dropped, ...again.dropped];
      kept = again.kept;
    }
  } catch (err) {
    log(maskSecrets(`preview --stop ${branch}: could not drop the database: ${err instanceof Error ? err.message : String(err)}`));
    return 1;
  } finally {
    if (rec && !serverLeft) removeIfMine(path, rec.supervisor);
  }
  const portNote = rec?.port && !serverLeft && (await somethingListens(rec.port)) ? [`port ${rec.port} now answers, not our server`] : [];
  log(
    [
      `preview --stop ${branch}:`,
      ...notes,
      ...(rec?.port ? [`port ${rec.port}`] : []),
      `dropped [${dropped.join(", ")}]`,
      ...(kept.length ? [`kept [${kept.map((k) => `${k.name}: ${k.reason}`).join("; ")}]`] : []),
      ...portNote,
    ].join(" "),
  );
  return serverLeft || kept.length > 0 ? 1 : 0;
}

export const sweepLockFromEnv = (env: Record<string, string | undefined>): string | undefined => (env.VITEST ? env.HOURGLASS_SWEEP_LOCK || undefined : undefined);

const USAGE = "usage: pnpm run pipeline preview [--stop [branch]]";

export function parsePreviewArgs(argv: string[]): { stop: boolean; branch?: string } | null {
  try {
    const { positionals, values } = parseArgs({ args: argv, options: { stop: { type: "boolean" } }, allowPositionals: true, strict: true });
    const stop = values.stop === true;
    if (positionals.length > 1 || (positionals.length === 1 && !stop)) return null;
    return { stop, branch: positionals[0] };
  } catch {
    return null;
  }
}

export async function previewCommand(argv: string[]): Promise<number> {
  const args = parsePreviewArgs(argv);
  if (!args) {
    console.error(USAGE);
    return 2;
  }
  if (args.branch !== undefined && !validBranchName(args.branch)) {
    console.error(`not a branch name: ${JSON.stringify(args.branch.slice(0, 80))}\n${USAGE}`);
    return 2;
  }
  return args.stop ? stopPreview({ branch: args.branch, sweepLock: sweepLockFromEnv(process.env) }) : runPreview();
}
