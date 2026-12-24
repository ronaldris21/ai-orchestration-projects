// CLK-246: the nightly full CI of the origin/dev tip, deploy chain included, in its own worktree. It runs from its own
// launchd agent, never inside the cd loop, so it cannot hold up a deploy of :3000. A red night notifies and files a
// complaint for the PM.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childEnv, git, runLogged, sharedProjectDir } from "./cd/exec";
import { installAgent, launchdLog, uninstallAgent } from "./cd/launchd";
import { EXIT_BUSY, fetchOrigin, notify } from "./cd/run";
import { prepareWorktree } from "./cd/worktree";
import { type CiRecord, ciRecordDir } from "./ci-record";
import { SLOT_LOCK_OPTS } from "./ci-slots";
import type { CommandArgs } from "./command-args";
import { maskSecrets } from "./env";
import { LockBusyError, withLock } from "./lock";

export const NIGHTLY_LABEL = "dev.hourglass.nightly";
export const NIGHTLY_AT = { Hour: 3, Minute: 17 };
export { EXIT_BUSY };
const TSV_HEADER = "time\tsha\tresult\trecord\tfailed_stage";

export type NightlyDeps = {
  /** Runs `fn` under the `nightly` lock; rejects at once when the lock is lost, which also aborts `fn`'s signal. */
  lock: (fn: (lost: AbortSignal) => Promise<number>) => Promise<number>;
  fetch: () => Promise<void>;
  tip: () => string;
  prepare: (sha: string, logFile: string) => Promise<string>;
  runCi: (cwd: string, logFile: string, lost: AbortSignal) => Promise<number>;
  recordFile: (sha: string) => string;
  notify: (title: string, message: string) => void;
  log: (m: string) => void;
  now: () => Date;
  runsDir: string;
  inboxDir: string;
};

const nightlyRunsDir = (shared: string): string => join(shared, ".ai-setup", "runs", "nightly");

const CI_COMMAND = ["pnpm", "run", "pipeline", "ci", "--deploy-tests", "always"] as const;

/** The night's CI, in its own process group, which dies with the lock. */
export async function runNightlyCi(cwd: string, logFile: string, lost: AbortSignal, command: readonly string[] = CI_COMMAND): Promise<number> {
  const [cmd = "", ...args] = command;
  return (await runLogged(cmd, args, logFile, { cwd, env: childEnv(), group: true, signal: lost })).code;
}

// No heartbeat check, as for CI slots: a slow answer under load must not throw a night away.
export const nightlyLock: NightlyDeps["lock"] = (fn) => withLock("nightly", (lock) => fn(lock.signal), SLOT_LOCK_OPTS);

function realDeps(): NightlyDeps {
  const shared = sharedProjectDir();
  const log = (m: string) => console.log(maskSecrets(`[nightly ${new Date().toISOString().slice(11, 19)}] ${m}`));
  return {
    lock: nightlyLock,
    fetch: () => fetchOrigin(log),
    tip: () => git(["rev-parse", "refs/remotes/origin/dev"]),
    prepare: (sha, logFile) => prepareWorktree({ env: "nightly" }, sha, logFile),
    runCi: runNightlyCi,
    recordFile: (sha) => join(ciRecordDir(shared), `${sha}.json`),
    notify,
    log,
    now: () => new Date(),
    runsDir: nightlyRunsDir(shared),
    inboxDir: join(shared, ".ai-setup", "complaints", "inbox"),
  };
}

/** The record this run wrote, or null: an older run of the same commit proves nothing about tonight. */
function recordSince(file: string, since: Date): CiRecord | null {
  try {
    const rec = JSON.parse(readFileSync(file, "utf8")) as CiRecord;
    return Date.parse(rec.startedAt) >= since.getTime() ? rec : null;
  } catch {
    return null;
  }
}

type Outcome = { sha: string; record: string; failedStage: string; detail: string };

async function runNight(deps: NightlyDeps, logFile: string, startedAt: Date, lost: AbortSignal): Promise<Outcome> {
  const out: Outcome = { sha: "unknown", record: "-", failedStage: "fetch", detail: "" };
  try {
    await deps.fetch();
    out.sha = deps.tip();
    out.failedStage = "worktree";
    const cwd = await deps.prepare(out.sha, logFile);
    out.failedStage = "ci";
    lost.throwIfAborted();
    const code = await deps.runCi(cwd, logFile, lost);
    const file = deps.recordFile(out.sha);
    const rec = recordSince(file, startedAt);
    if (rec) out.record = file;
    const red = rec?.stages.find((s) => !s.ok)?.name;
    if (code === 0 && rec?.ok && rec.deployTests === "ran") out.failedStage = "";
    else out.failedStage = red ?? (rec ? "record" : "ci");
  } catch (err) {
    out.detail = maskSecrets(err instanceof Error ? err.message : String(err));
  }
  return out;
}

/** One complaint per commit, in the COMPLAINTS.md format. */
function fileComplaint(deps: NightlyDeps, o: Outcome, logFile: string): void {
  const sha12 = o.sha.slice(0, 12);
  const suffix = `-nightly-deploy-tests-${sha12}.md`;
  mkdirSync(deps.inboxDir, { recursive: true });
  if (o.sha !== "unknown" && readdirSync(deps.inboxDir).some((f) => f.endsWith(suffix))) return;
  const stamp = deps.now().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const body = `---
persona: nightly
type: bug
severity: 2
build: ${sha12}
---

## What I tried
The nightly \`pnpm run pipeline ci --deploy-tests always\` on the origin/dev tip.

## Expected
A green run.

## Actual
Red at stage \`${o.failedStage}\`.${o.detail ? ` ${o.detail}` : ""}

## Evidence
Log: ${logFile}. CI record: ${o.record}.
`;
  writeFileSync(join(deps.inboxDir, `${stamp}${suffix}`), maskSecrets(body));
}

/** The night's row in nightly.tsv and, when it is red, its complaint. Local files only: the database may be what is down. */
function record(deps: NightlyDeps, o: Outcome, startedAt: Date, logFile: string): void {
  mkdirSync(deps.runsDir, { recursive: true });
  const tsv = join(deps.runsDir, "nightly.tsv");
  if (!existsSync(tsv)) appendFileSync(tsv, `${TSV_HEADER}\n`);
  appendFileSync(tsv, `${[startedAt.toISOString(), o.sha, o.failedStage ? "red" : "green", o.record, o.failedStage || "-"].join("\t")}\n`);
  if (o.failedStage) fileComplaint(deps, o, logFile);
}

async function underNightlyLock(deps: NightlyDeps, startedAt: Date, logFile: string, lost: AbortSignal): Promise<number> {
  const o = await runNight(deps, logFile, startedAt, lost);
  if (lost.aborted) return 1; // nightlyCommand records a lost lock
  if (o.failedStage) deps.notify(`Hourglass nightly: dev ${o.sha.slice(0, 12)} red at ${o.failedStage}`, `log: ${logFile}`);
  else deps.log(`dev ${o.sha.slice(0, 12)} green`);
  record(deps, o, startedAt, logFile);
  return o.failedStage ? 1 : 0;
}

export async function nightlyCommand(args: readonly string[], deps: NightlyDeps = realDeps()): Promise<number> {
  if (args.some((a) => a !== "--dry-run")) {
    console.error("usage: pnpm run pipeline nightly [--dry-run]");
    return 2;
  }
  if (args.includes("--dry-run")) {
    deps.log("dry run: would fetch, check out the origin/dev tip in the nightly worktree and run `pipeline ci --deploy-tests always` there; nothing is run");
    return 0;
  }
  const startedAt = deps.now();
  const logFile = join(deps.runsDir, `${startedAt.toISOString().replace(/[:.]/g, "-")}.log`);
  let night: Promise<number> | undefined;
  try {
    return await deps.lock((lost) => (night = underNightlyLock(deps, startedAt, logFile, lost)));
  } catch (err) {
    if (!(err instanceof LockBusyError)) {
      // db-test down at 03:17, or the lock lost mid-run: a night that never ran must not look like a quiet green one.
      const detail = maskSecrets(err instanceof Error ? err.message : String(err));
      deps.notify("Hourglass nightly could not run", detail);
      record(deps, { sha: "unknown", record: "-", failedStage: "lock", detail }, startedAt, night ? logFile : launchdLog(deps.runsDir));
      await night?.catch(() => {}); // the killed CI is gone before this process exits
      throw err;
    }
    console.error("another nightly run holds the nightly lock; nothing was done");
    return EXIT_BUSY;
  }
}

export const nightlyInstall = (args: CommandArgs["nightly:install"]): Promise<number> =>
  installAgent({ label: NIGHTLY_LABEL, command: "nightly", schedule: { calendar: NIGHTLY_AT }, runsDir: nightlyRunsDir(sharedProjectDir()) }, args);
export const nightlyUninstall = (args: CommandArgs["nightly:uninstall"]): Promise<number> => uninstallAgent(NIGHTLY_LABEL, args);
