// `pnpm pipeline cd` (CLK-45): each environment runs the tip of its branch. The rules are in plan.ts; this file wires
// them to git, /api/health, the deploys, deploys.tsv, the log folder and the team notification path.
//
// The trigger stays thin: it decides *whether* to deploy and calls the deploy. Testing and production go through
// `pnpm pipeline deploy --env <env>` (CLK-2) with every gate it has; development goes through deployDevelopment.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT, maskSecrets } from "../env";
import { type Lock, LockBusyError, acquireLock } from "../lock";
import { deployDevelopment } from "./develop";
import { cdPaths, childEnv, git, gitOk, lastLines, mainCheckout, runLogged, servedVersion } from "./exec";
import {
  type CdRecord,
  type CycleDeps,
  type CycleOptions,
  DEPLOYS_HEADER,
  type DeployOutcome,
  PAIRS,
  type Pair,
  formatCdRecord,
  isCdEnv,
  lastAttempt,
  pairFor,
  parseCdRecords,
  runCycle,
  short,
  statusLine,
} from "./plan";
import { prepareWorktree } from "./worktree";

export const EXIT_BUSY = 75; // EX_TEMPFAIL, like CLK-2's deploy: another CD run holds the lock
export const INTERVAL_MS = 60_000;

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");
const log = (msg: string) => console.log(maskSecrets(`[cd ${new Date().toISOString().slice(11, 19)}] ${msg}`));

/**
 * THE call into CLK-2's deploy, and its stub until CLK-2 is on the deployed branch: runs `pnpm pipeline deploy --env
 * <env>` in the worktree, i.e. the deploy code of the very commit being deployed. If that commit doesn't have CLK-2's
 * deploy yet, the attempt is recorded as skipped. CLK-2's exit 75 (its deploy lock is busy) is not an attempt.
 */
export async function runPipelineDeploy(env: "testing" | "production", source: string, logFile: string): Promise<DeployOutcome> {
  if (!existsSync(join(source, "scripts", "lib", "deploy", "pipeline.ts"))) {
    return { result: "skipped", note: "pnpm pipeline deploy is not on this commit yet (CLK-2)", log: logFile };
  }
  // `pnpm run`, not `pnpm pipeline`: pnpm's built-in pipeline command rejects flags such as --env.
  const r = await runLogged("pnpm", ["run", "pipeline", "deploy", "--env", env], logFile, { cwd: source, env: childEnv() });
  if (r.code === 0) return { result: "ok", log: logFile };
  if (r.code === EXIT_BUSY) return { result: "busy", log: logFile };
  return { result: "failed", failedStep: "pipeline deploy", note: lastLines(r.tail), log: logFile };
}

async function deployPair(pair: Pair, sha: string): Promise<DeployOutcome> {
  const logFile = join(cdPaths().runs, `${stamp()}-${pair.env}-${short(sha)}.log`);
  let source: string;
  try {
    source = await prepareWorktree(pair.env, sha, logFile);
  } catch (err) {
    return { result: "failed", failedStep: "worktree", note: err instanceof Error ? err.message : String(err), log: logFile };
  }
  log(`  worktree ${source} at ${short(sha)}`);
  if (pair.env === "development") return deployDevelopment(sha, source, logFile, log);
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
function notify(title: string, message: string): void {
  const safeTitle = maskSecrets(title);
  const safeMsg = maskSecrets(message);
  console.error(`\n!!!!! ${safeTitle}\n!!!!! ${safeMsg}\n`);
  const bin = join(mainCheckout(), "ai-setup", "bin");
  const tool = ["notify", "ai-notify"].map((n) => join(bin, n)).find((p) => existsSync(p));
  if (tool) spawnSync(tool, [safeTitle, safeMsg], { stdio: "ignore", timeout: 15_000 });
}

const realDeps = (): CycleDeps => ({
  fetch: async () => {
    const r = spawnSync("git", ["fetch", "--quiet", "--prune", "origin"], { cwd: PROJECT_ROOT, encoding: "utf8", timeout: 120_000 });
    if (r.status !== 0) throw new Error(`git fetch origin failed: ${lastLines(r.stderr ?? "")}`);
  },
  tip: async (branch) => (gitOk(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]) ? git(["rev-parse", `refs/remotes/origin/${branch}`]) : null),
  served: (pair) => servedVersion(pair.port),
  records: readRecords,
  record: appendRecord,
  deploy: deployPair,
  notify,
  log,
  now: Date.now,
});

export type CdArgs = CycleOptions & { once: boolean };

/** `--once`, `--retry`, `--only <env>` (repeatable; only the three fixed environment names). */
export function parseCdArgs(args: readonly string[]): CdArgs | string {
  const out: CdArgs = { once: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--once") out.once = true;
    else if (a === "--retry") out.retry = true;
    else if (a === "--only") {
      const env = args[++i] ?? "";
      if (!isCdEnv(env)) return `--only takes one of ${PAIRS.map((p) => p.env).join(", ")}, not "${env}"`;
      out.only = [...(out.only ?? []), env];
    } else return `unknown argument ${a}`;
  }
  return out;
}

async function underCdLock(fn: (lock: Lock) => Promise<number>): Promise<number> {
  let lock: Lock;
  try {
    lock = await acquireLock("cd");
  } catch (err) {
    if (err instanceof LockBusyError) {
      console.error(`another continuous-deploy run holds the cd lock (${err.holder?.applicationName ?? "unknown"}); nothing was done`);
      return EXIT_BUSY;
    }
    throw err;
  }
  try {
    return await fn(lock);
  } finally {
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
  return underCdLock(async (lock) => {
    if (parsed.once) {
      const entries = await runCycle(realDeps(), parsed);
      return entries.some((e) => e.outcome?.result === "failed") ? 1 : 0;
    }
    log(`continuous deploy started (pid ${process.pid}); every ${INTERVAL_MS / 1000}s: ${PAIRS.filter((p) => !parsed.only || parsed.only.includes(p.env)).map((p) => `${p.branch} → ${p.env} :${p.port}`).join(", ")}`);
    while (!lock.signal.aborted) {
      try {
        await runCycle(realDeps(), parsed);
      } catch (err) {
        log(`cycle failed, next one in ${INTERVAL_MS / 1000}s: ${err instanceof Error ? err.message : String(err)}`);
      }
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, INTERVAL_MS);
        lock.signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
      });
    }
    log("the cd lock was lost; stopping");
    return 1;
  });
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
  return underCdLock(async () => {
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
    const out = await deployPair(pair, sha);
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
  });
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
    lines.push(statusLine({ pair, tip, served, behind, last: lastAttempt(records, pair.env) }));
  }
  return lines;
}
