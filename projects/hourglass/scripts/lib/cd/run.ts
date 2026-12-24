// `pnpm pipeline cd` (CLK-45): each environment runs the tip of its branch. The rules are in plan.ts; this file wires
// them to git, /api/health, the deploys, deploys.tsv, the log folder and the team notification path.
//
// The trigger stays thin: it decides *whether* to deploy and calls the deploy. Testing and production go through
// `pnpm run pipeline deploy --env <env>` (CLK-2) with every gate it has; development goes through deployDevelopment.
import { execFile, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { PROJECT_ROOT, maskSecrets } from "../env";
import { type Lock, LockBusyError, acquireLock, lockSessionName } from "../lock";
import { HOST, pidAlive } from "../proc";
import { deployDevelopment } from "./develop";
import { cdPaths, childEnv, git, gitOk, lastLines, mainCheckout, runLogged, servedVersion } from "./exec";
import {
  type CdLiveRun,
  type CdRecord,
  type CycleDeps,
  type CdEnv,
  type CycleOptions,
  DEPLOYS_HEADER,
  type DeployOutcome,
  PAIRS,
  type Pair,
  cdLiveLine,
  formatCdRecord,
  isCdEnv,
  lastAttempt,
  pairFor,
  pinFor,
  parseCdRecords,
  runCycle,
  short,
  statusLine,
} from "./plan";
import { LOOP_TAG, ONCE_TAG, retrying, runCdLoop } from "./retake";
import { prepareWorktree } from "./worktree";

export const EXIT_BUSY = 75; // EX_TEMPFAIL, like CLK-2's deploy: another CD run holds the lock
export const INTERVAL_MS = 60_000;

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");
const log = (msg: string) => console.log(maskSecrets(`[cd ${new Date().toISOString().slice(11, 19)}] ${msg}`));

/**
 * The one call into CLK-2's deploy: `pnpm run pipeline deploy --env <env>` in the worktree, i.e. the deploy code of the very
 * commit being shipped, with all of its gates. CLK-2's exit 75 (its deploy lock is busy) is not an attempt.
 */
export async function runPipelineDeploy(env: "testing" | "production", source: string, logFile: string): Promise<DeployOutcome> {
  // `pnpm run`, not `pnpm pipeline`: pnpm's built-in pipeline command rejects flags such as --env.
  const r = await runLogged("pnpm", ["run", "pipeline", "deploy", "--env", env], logFile, { cwd: source, env: childEnv() });
  if (r.code === 0) return { result: "ok", log: logFile };
  if (r.code === EXIT_BUSY) return { result: "busy", log: logFile };
  return { result: "failed", failedStep: "pipeline deploy", note: lastLines(r.tail), log: logFile };
}

async function deployPair(pair: Pair, sha: string, assertHeld: () => Promise<void>): Promise<DeployOutcome> {
  const logFile = join(cdPaths().runs, `${stamp()}-${pair.env}-${short(sha)}.log`);
  let source: string;
  try {
    source = await prepareWorktree(pair, sha, logFile);
  } catch (err) {
    return { result: "failed", failedStep: "worktree", note: err instanceof Error ? err.message : String(err), log: logFile };
  }
  log(`  worktree ${source} at ${short(sha)}`);
  if (pair.env === "development") return deployDevelopment(sha, source, logFile, log, assertHeld);
  return runPipelineDeploy(pair.env, source, logFile);
}

function readRecords(): CdRecord[] {
  const file = cdPaths().deploys;
  return existsSync(file) ? parseCdRecords(readFileSync(file, "utf8")) : [];
}

function appendRecord(r: CdRecord): void {
  const file = cdPaths().deploys;
  if (!existsSync(file)) appendFileSync(file, `${DEPLOYS_HEADER}\n`);
  appendFileSync(file, `${formatCdRecord(r)}\n`);
}

/** ai-setup/bin/notify if the team has one, else ai-notify; always also a loud line on stderr. */
export function notify(title: string, message: string): void {
  const safeTitle = maskSecrets(title);
  const safeMsg = maskSecrets(message);
  console.error(`\n!!!!! ${safeTitle}\n!!!!! ${safeMsg}\n`);
  const bin = join(mainCheckout(), "ai-setup", "bin");
  const tool = ["notify", "ai-notify"].map((n) => join(bin, n)).find((p) => existsSync(p));
  if (tool) spawnSync(tool, [safeTitle, safeMsg], { stdio: "ignore", timeout: 15_000 });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const execFileAsync = promisify(execFile);

/** Async, so the event loop keeps answering lock heartbeats while git waits on the network (a spawnSync here blocked them). */
async function asyncGitFetch(): Promise<void> {
  try {
    await execFileAsync("git", ["fetch", "--quiet", "--prune", "origin"], { cwd: PROJECT_ROOT, timeout: 120_000 });
  } catch (err) {
    throw new Error(`git fetch origin failed: ${lastLines((err as { stderr?: string }).stderr ?? (err instanceof Error ? err.message : String(err)))}`);
  }
}

export const fetchOrigin = (say: (message: string) => void): Promise<void> => retrying("git fetch origin", asyncGitFetch, { attempts: 3, sleep, log: say });

const unguarded = async () => {};

/** `lock` is the cd lock this run holds; a dry run has none, and nothing to guard. */
const realDeps = (lock?: Lock): CycleDeps => ({
  fetch: () => fetchOrigin(log),
  assertHeld: lock ? lock.assertHeld : unguarded,
  tip: async (branch) => (gitOk(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]) ? git(["rev-parse", `refs/remotes/origin/${branch}`]) : null),
  served: (pair) => servedVersion(pair.port),
  records: readRecords,
  record: appendRecord,
  deploy: (pair, sha) => deployPair(pair, sha, lock ? lock.assertHeld : unguarded),
  notify,
  log,
  now: Date.now,
});

export type CdArgs = CycleOptions & { once: boolean; unpin?: CdEnv };

const envArg = (flag: string, env: string) => `${flag} takes one of ${PAIRS.map((p) => p.env).join(", ")}, not "${env}"`;

/**
 * `--once`, `--retry`, `--dry-run` (with --once), `--only <env>` (repeatable), `--unpin <env>` (alone). Environment
 * names must be one of the three fixed ones.
 */
export function parseCdArgs(args: readonly string[]): CdArgs | string {
  const out: CdArgs = { once: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--once") out.once = true;
    else if (a === "--retry") out.retry = true;
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--only" || a === "--unpin") {
      const env = args[++i] ?? "";
      if (!isCdEnv(env)) return envArg(a, env);
      if (a === "--unpin") out.unpin = env;
      else out.only = [...(out.only ?? []), env];
    } else return `unknown argument ${a}`;
  }
  if (out.dryRun && !out.once) return "--dry-run goes with --once: `pnpm run pipeline cd --once --dry-run`";
  if (out.unpin && (out.once || out.only || out.retry || out.dryRun)) return "--unpin <env> takes no other arguments";
  return out;
}

/**
 * `--unpin <env>`: a human releases the env after a rollback. It appends an `unpinned` row; from then on CD ignores the
 * env's earlier rollbacks and failed attempts, so the next pass may deploy the branch tip again. No lock: a running
 * loop picks the row up on its next pass.
 */
function unpin(env: CdEnv): number {
  const pair = pairFor(env);
  const ref = `refs/remotes/origin/${pair.branch}`;
  const tip = gitOk(["rev-parse", "--verify", "--quiet", ref]) ? git(["rev-parse", ref]) : null;
  if (!tip) {
    console.error(`origin/${pair.branch} is unknown; git fetch first`);
    return 1;
  }
  const pin = pinFor(readRecords(), pair, tip);
  appendRecord({ time: new Date().toISOString(), action: `cd-${env}`, sha: tip, result: "unpinned", durationS: 0, prevSha: "", failedStep: "", note: `unpinned by ${userInfo().username}`, branch: pair.branch });
  log(`${env} unpinned${pin ? ` (was: ${pin.reason})` : " (it was not pinned)"}; earlier rollbacks and failed attempts no longer block origin/${pair.branch} ${short(tip)}`);
  return 0;
}

export const LIVE_FILE = "cd-live.json";

/** Temp file, then rename, so a reader never sees half a record. */
export function writeLiveRun(dir: string, run: CdLiveRun): void {
  const tmp = join(dir, `${LIVE_FILE}.${process.pid}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(run)}\n`);
  renameSync(tmp, join(dir, LIVE_FILE));
}

/** The record of a live run on `host`; null when absent, unreadable, from another host or from a dead pid. */
export function readLiveRun(dir: string, who: { host: string; alive: (pid: number) => boolean }): CdLiveRun | null {
  try {
    const run = JSON.parse(readFileSync(join(dir, LIVE_FILE), "utf8")) as Partial<CdLiveRun>;
    const valid = typeof run.pid === "number" && typeof run.host === "string" && typeof run.startedAt === "string" && Array.isArray(run.targets) && (run.mode === "loop" || run.mode === "once");
    return valid && run.host === who.host && who.alive(run.pid as number) ? (run as CdLiveRun) : null;
  } catch {
    return null;
  }
}

/** Removes the record, but only if `pid` wrote it. */
export function clearLiveRun(dir: string, pid: number): void {
  try {
    const run = JSON.parse(readFileSync(join(dir, LIVE_FILE), "utf8")) as Partial<CdLiveRun>;
    if (run.pid === pid) rmSync(join(dir, LIVE_FILE), { force: true });
  } catch {
    // absent or unreadable: nothing of ours to remove
  }
}

/** The CD run that holds the cd lock right now on this host, or null. `pnpm pipeline status` prints it; no lock is taken. */
export const liveCdRun = (): CdLiveRun | null => readLiveRun(cdPaths().runs, { host: HOST, alive: pidAlive });

/** Holds the cd lock for `fn` and records the run in cd-live.json for as long as it holds it. */
async function underCdLock(fn: (lock: Lock) => Promise<number>, live: Pick<CdLiveRun, "mode" | "targets">): Promise<number> {
  let lock: Lock;
  try {
    lock = await acquireLock("cd", { tag: ONCE_TAG });
  } catch (err) {
    if (err instanceof LockBusyError) {
      console.error(`another continuous-deploy run holds the cd lock (${err.holder?.applicationName ?? "unknown"}); nothing was done`);
      return EXIT_BUSY;
    }
    throw err;
  }
  const dir = cdPaths().runs;
  try {
    mkdirSync(dir, { recursive: true });
    writeLiveRun(dir, { pid: process.pid, host: HOST, startedAt: new Date().toISOString(), ...live });
    return await fn(lock);
  } finally {
    clearLiveRun(dir, process.pid);
    await lock.release();
  }
}

/** Entry for `pnpm pipeline cd` (loop) and `pnpm pipeline cd-once` / `pnpm run pipeline cd --once`. */
export async function cdCommand(args: readonly string[]): Promise<number> {
  const parsed = parseCdArgs(args);
  if (typeof parsed === "string") {
    console.error(parsed);
    return 2;
  }
  mkdirSync(cdPaths().runs, { recursive: true });
  if (parsed.unpin) return unpin(parsed.unpin);
  if (parsed.dryRun) {
    // Changes nothing, so it takes no lock and doesn't fetch: the plan is against origin as of the last fetch.
    log("dry run: plan against origin as of the last fetch; nothing is fetched, deployed, recorded or notified");
    await runCycle(realDeps(), parsed);
    return 0;
  }
  const targets = [...(parsed.only ?? PAIRS.map((p) => p.env))];
  if (parsed.once) {
    return underCdLock(
      async (lock) => {
        const entries = await runCycle(realDeps(lock), parsed);
        return entries.some((e) => e.outcome?.result === "failed" || e.outcome?.result === "lost") ? 1 : 0;
      },
      { mode: "once", targets },
    );
  }
  const dir = cdPaths().runs;
  const holder = await runCdLoop({
    tryAcquire: () => acquireLock("cd", { tag: LOOP_TAG }),
    selfName: lockSessionName("cd", LOOP_TAG),
    sleep,
    log,
    intervalMs: INTERVAL_MS,
    startedMessage: `continuous deploy started (pid ${process.pid}); every ${INTERVAL_MS / 1000}s: ${PAIRS.filter((p) => !parsed.only || parsed.only.includes(p.env)).map((p) => `${p.branch} → ${p.env} :${p.port}`).join(", ")}`,
    cycle: async (lock) => void (await runCycle(realDeps(lock), parsed)),
    onHeld: () => writeLiveRun(dir, { pid: process.pid, host: HOST, startedAt: new Date().toISOString(), mode: "loop", targets }),
    onLost: () => clearLiveRun(dir, process.pid),
  });
  console.error(maskSecrets(`another cd loop holds the cd lock: ${holder.applicationName || "an unnamed session"} (backend ${holder.backendPid}, since ${holder.since}); exiting`));
  return EXIT_BUSY;
}

/**
 * `pnpm run pipeline deploy-dev [--sha <commit>]`: the manual development deploy, the same steps CD runs. The commit
 * must be on origin/dev (default: its tip). It holds the cd lock, so it never races the loop.
 */
export async function deployDevCommand(args: readonly string[]): Promise<number> {
  const i = args.indexOf("--sha");
  const want = i >= 0 ? args[i + 1] : "refs/remotes/origin/dev";
  if (!want || !/^[0-9a-f]{7,40}$|^refs\/remotes\/origin\/dev$/.test(want)) {
    console.error("usage: pnpm run pipeline deploy-dev [--sha <commit on origin/dev>]");
    return 2;
  }
  mkdirSync(cdPaths().runs, { recursive: true });
  return underCdLock(async (lock) => {
    await realDeps().fetch();
    const sha = git(["rev-parse", "--verify", `${want}^{commit}`]);
    if (!gitOk(["merge-base", "--is-ancestor", sha, "refs/remotes/origin/dev"])) {
      console.error(`refusing: ${short(sha)} is not on origin/dev`);
      return 1;
    }
    const pair = pairFor("development");
    const before = await servedVersion(pair.port);
    log(`development DEPLOY ${short(sha)} (manual)`);
    const t0 = Date.now();
    const out = await deployPair(pair, sha, lock.assertHeld);
    if (out.result === "lost") {
      log(`development deploy of ${short(sha)} stopped: the cd lock was lost${out.failedStep ? ` before ${out.failedStep}` : ""}; not an attempt, nothing recorded (log: ${out.log})`);
      return 1;
    }
    const after = await servedVersion(pair.port);
    const ok = out.result === "ok" && after === short(sha);
    appendRecord({
      time: new Date(t0).toISOString(),
      action: "cd-development",
      sha,
      result: ok ? "ok" : "failed",
      durationS: Math.round((Date.now() - t0) / 1000),
      prevSha: before ?? "",
      failedStep: ok ? "" : (out.failedStep ?? "verify"),
      note: ["manual deploy-dev", ok ? "" : out.note].filter(Boolean).join("; "),
      branch: "dev",
    });
    log(`development ${ok ? "DEPLOYED" : "FAILED"} ${short(sha)}${out.note && !ok ? `: ${out.note}` : ""} (log: ${out.log})`);
    return ok ? 0 : 1;
  }, { mode: "once", targets: ["development"] });
}

/** For `pnpm pipeline status`: branch tip vs deployed commit per environment, as of the last fetch. */
export async function cdStatusLines(): Promise<string[]> {
  const records = readRecords();
  const lines: string[] = [];
  for (const pair of PAIRS) {
    const ref = `refs/remotes/origin/${pair.branch}`;
    const tip = gitOk(["rev-parse", "--verify", "--quiet", ref]) ? git(["rev-parse", ref]) : null;
    const served = await servedVersion(pair.port);
    let behind: number | null = null;
    if (tip && served && /^[0-9a-f]{7,40}$/.test(served) && gitOk(["merge-base", "--is-ancestor", served, tip])) {
      behind = Number(git(["rev-list", "--count", `${served}..${tip}`]));
    }
    lines.push(statusLine({ pair, tip, served, behind, last: lastAttempt(records, pair.env), pin: tip ? pinFor(records, pair, tip) : null }));
  }
  const live = liveCdRun();
  lines.push(cdLiveLine(live, live !== null));
  return lines;
}
