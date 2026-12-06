// `pnpm pipeline deploy` and `pnpm pipeline rollback`. The steps and their safety rules are in docs/operations.md.
//
// Race safety: both commands hold the exclusive `deploy` lock (scripts/lib/lock.ts) for their whole run, and refuse
// at once, changing nothing, when another process holds it. A deploy pins the commit it started from: the image,
// the migrations, the rehearsal and the smoke suite all come from `git archive <sha>`, so commits landing on main
// mid-deploy, or edits to the working tree, can't leak in.
//
// Production only ever runs reviewed commits: a clean `main` whose tip is on origin/main. `--allow-branch` ships any
// other commit to testing only.
//
// The pipeline migrates by calling runMigrations directly, after the backup and the rehearsal. It does not go through
// `pnpm db:migrate` and does not set HOURGLASS_DEPLOY.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { registerCleanup } from "../cleanup";
import { PROJECT_ROOT, maskSecrets } from "../env";
import { type Lock, LockBusyError, acquireLock } from "../lock";
import {
  backupProduction,
  createRehearsalDb,
  envUrl,
  lockHeldByThisProcess,
  migrationState,
  restoreIntoTesting,
  runMigrations,
  sweepRehearsalDbs,
  tableCounts,
  testingDbUrlInNetwork,
} from "./database";
import {
  APP,
  bootCheck,
  buildImage,
  imageExists,
  imageRef,
  runningImage,
  shaOfImage,
  smokeTest,
  swapApp,
  sweepRehearsalContainers,
  waitHealthy,
} from "./docker";
import { must } from "./exec";
import {
  DEPLOYS_HEADER,
  type DeployAction,
  type DeployRecord,
  type TableCounts,
  backupName,
  backupsToPrune,
  busyMessage,
  countMismatches,
  dataLossProblems,
  formatRecord,
  parseRecords,
  productionBlockedReason,
  rehearsalDbName,
  rollbackTarget,
  tagOf,
} from "./history";

export const EXIT_BUSY = 75; // EX_TEMPFAIL: another deploy holds the lock; try again later.

const git = (...args: string[]) => execFileSync("git", args, { cwd: PROJECT_ROOT, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
const gitOk = (...args: string[]) => spawnSync("git", args, { cwd: PROJECT_ROOT, stdio: "ignore" }).status === 0;

/** Whether origin/main contains the commit (the commit object must exist locally; unknown commits are not on it). */
const onOriginMain = (sha: string) => gitOk("merge-base", "--is-ancestor", sha, "origin/main");

/** The project folder in the main checkout: deploy records and backups are shared by every worktree, like the locks. */
export function sharedProjectDir(): string {
  const common = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  return join(dirname(common), git("rev-parse", "--show-prefix"));
}

const paths = () => {
  const base = join(sharedProjectDir(), ".ai-setup");
  return { deploys: join(base, "deploys.tsv"), backups: join(base, "backups"), compose: join(sharedProjectDir(), "infra", "docker-compose.yml") };
};

function readHistory(): DeployRecord[] {
  const file = paths().deploys;
  return existsSync(file) ? parseRecords(readFileSync(file, "utf8")) : [];
}

function appendHistory(r: DeployRecord): void {
  const file = paths().deploys;
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) appendFileSync(file, `${DEPLOYS_HEADER}\n`);
  appendFileSync(file, `${formatRecord(r)}\n`);
}

function makeLogger(label: string) {
  const t0 = Date.now();
  const log = (msg: string) => console.log(maskSecrets(`[${label} +${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`));
  return { t0, log, prefix: `[${label}]   ` };
}

/**
 * Runs `fn` holding the exclusive `deploy` lock (scripts/lib/lock.ts: a Postgres advisory lock with exactly one
 * holder, released on exit, on SIGINT/SIGTERM, or when this process dies). If another run holds it, prints who and
 * returns EXIT_BUSY having changed nothing.
 */
async function underDeployLock(fn: () => Promise<number>): Promise<number> {
  let lock: Lock;
  try {
    lock = await acquireLock("deploy");
  } catch (err) {
    if (err instanceof LockBusyError) {
      console.error(busyMessage(err.holder));
      return EXIT_BUSY;
    }
    throw err;
  }
  try {
    return await fn();
  } finally {
    await lock.release();
  }
}

const INJECT = process.env.HOURGLASS_DEPLOY_FAIL_AT; // test hook: fail right after the named step's work

export type DeployOptions = { allowBranch?: boolean };

export const deploy = (opts: DeployOptions = {}) => underDeployLock(() => deployLocked(opts));

async function deployLocked(opts: DeployOptions): Promise<number> {
  // 0. Pin the commit. Everything below uses `sha`, never HEAD or main again.
  const sha = git("rev-parse", "HEAD");
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  const { t0, log, prefix } = makeLogger(`deploy ${tagOf(sha)}`);
  const dirty = git("status", "--porcelain", "--untracked-files=no", "--", ".") !== "";
  if (dirty) {
    console.error(`refusing to deploy: tracked files under ${PROJECT_ROOT} have uncommitted changes`);
    return 1;
  }
  const blocked = productionBlockedReason({
    branch,
    dirty,
    sha,
    mainSha: gitOk("rev-parse", "--verify", "--quiet", "main") ? git("rev-parse", "main") : "",
    onOriginMain: onOriginMain(sha),
  });
  if (blocked && !opts.allowBranch) {
    console.error(`refusing to deploy ${tagOf(sha)} to production: ${blocked}. \`pnpm run pipeline deploy --allow-branch\` ships it to testing only.`);
    return 1;
  }
  const testingOnly = blocked !== null;
  const action: DeployAction = testingOnly ? "test-deploy" : "deploy";
  log(`pinned ${sha} (branch ${branch})${testingOnly ? ` · TESTING ONLY: ${blocked}` : ""}`);
  const prevProd = shaOfImage(await runningImage("app-prod"));
  const note = testingOnly ? `testing only: ${blocked}` : "";

  // Leftovers of crashed runs. A rehearsal copy whose owner is still alive is never touched.
  const swept = await sweepRehearsalDbs();
  const sweptContainers = await sweepRehearsalContainers(swept.live);
  if (swept.dropped.length || sweptContainers) log(`swept leftovers of crashed runs: ${swept.dropped.length} databases, ${sweptContainers} containers`);

  const work = mkdtempSync(join(tmpdir(), `hourglass-deploy-${tagOf(sha)}-`));
  const unregisterWork = registerCleanup(() => rmSync(work, { recursive: true, force: true }));
  const src = join(work, "src");
  const migrations = join(src, "drizzle");
  let failedStep = "";
  let backupFile = "";
  let backupCounts: TableCounts = {};
  let prodTouched = false;
  let recorded = false;

  const finish = (result: DeployRecord["result"], extra = "") => {
    if (recorded) return;
    recorded = true;
    const durationS = Math.round((Date.now() - t0) / 1000);
    appendHistory({ time: new Date(t0).toISOString(), action, sha, result, durationS, prevSha: prevProd, failedStep, note: [note, extra].filter(Boolean).join("; ") });
    log(`${result === "ok" ? (testingOnly ? "DEPLOYED TO TESTING" : "DEPLOYED") : "DEPLOY FAILED"} ${tagOf(sha)} in ${durationS}s (recorded in ${paths().deploys})`);
  };
  // Interrupted (SIGINT/SIGTERM/SIGHUP): put production back if we touched it, and record the run. Cleanups run newest
  // first, so the rehearsal copy and partial backup go first, then this, then the work dir and the lock.
  const unregisterInterrupt = registerCleanup(async () => {
    log(`interrupted during ${failedStep || "step"}`);
    if (prodTouched) await recoverProduction(prevProd, backupFile, log, prefix);
    finish("failed", "interrupted");
  });

  let current = "";
  const step = async (name: string, fn: () => Promise<string | void>) => {
    const s = Date.now();
    current = name;
    failedStep = name; // until it succeeds, so an interrupt reports the step it hit
    await ensureDeployLock(name);
    log(`▶ ${name}`);
    const summary = await fn();
    if (INJECT === name) throw new Error(`injected failure after step "${name}" (HOURGLASS_DEPLOY_FAIL_AT)`);
    failedStep = "";
    log(`✔ ${name} (${((Date.now() - s) / 1000).toFixed(1)}s)${summary ? `: ${summary}` : ""}`);
  };

  try {
    await step("build", async () => {
      mkdirSync(src);
      const subdir = git("rev-parse", "--show-prefix").replace(/\/$/, "");
      await must("git", ["archive", "--format=tar", `--output=${join(work, "src.tar")}`, `${sha}:${subdir}`], { cwd: git("rev-parse", "--show-toplevel") });
      await must("tar", ["-xf", join(work, "src.tar"), "-C", src]);
      const built = await buildImage(sha, src, prefix);
      // The smoke suite runs from the pinned tree; it borrows this checkout's installed dependencies.
      symlinkSync(join(PROJECT_ROOT, "node_modules"), join(src, "node_modules"), "dir");
      return built ? `built ${imageRef(sha)}` : `${imageRef(sha)} already exists, reused (idempotent)`;
    });

    await step("test", async () => {
      const { applied } = await runMigrations(envUrl("testing"), { migrationsFolder: migrations });
      await swapApp("app-test", sha, prefix);
      await waitHealthy(APP["app-test"].url, sha);
      await smokeTest(APP["app-test"].url, APP["app-test"].env, sha, prefix, src);
      return `testing migrated (+${applied}), app-test on ${imageRef(sha)}, smoke passed on :3100`;
    });

    if (!testingOnly) {
      await step("backup", async () => {
        const dir = paths().backups;
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        backupFile = join(dir, backupName(new Date(), sha));
        backupCounts = await backupProduction(backupFile);
        const pruned = backupsToPrune(readdirSync(dir));
        for (const f of pruned) rmSync(join(dir, f));
        const rows = Object.values(backupCounts).reduce((a, b) => a + b, 0);
        return `${backupFile} (${(statSync(backupFile).size / 1024).toFixed(1)} KiB, mode 600; snapshot of ${Object.keys(backupCounts).length} tables / ${rows} rows)${pruned.length ? `; pruned ${pruned.length} old` : ""}`;
      });

      await step("rehearsal", async () => {
        const db = await createRehearsalDb(rehearsalDbName(sha));
        try {
          // The backup is verified by restoring it: the copy must hold exactly production's rows at backup time.
          await restoreIntoTesting(backupFile, db.name);
          const restored = await tableCounts(db.url);
          const mismatches = countMismatches(backupCounts, restored);
          if (mismatches.length) throw new Error(`backup does not restore to production's data: ${mismatches.join("; ")}`);
          const { applied } = await runMigrations(db.url, { migrationsFolder: migrations });
          const again = await runMigrations(db.url, { migrationsFolder: migrations });
          if (again.applied !== 0) throw new Error(`migrations are not idempotent: a second run applied ${again.applied}`);
          const state = await migrationState(db.url, migrations);
          if (state.recorded < state.inJournal) throw new Error(`only ${state.recorded} of ${state.inJournal} migrations recorded`);
          const problems = dataLossProblems(restored, await tableCounts(db.url));
          if (problems.length) throw new Error(`migration loses data: ${problems.join("; ")}`);
          const health = await bootCheck(sha, db.name, testingDbUrlInNetwork(db.name));
          if (health.db !== "ok" || health.version !== tagOf(sha)) throw new Error(`new image unhealthy on the copy: ${JSON.stringify(health)}`);
          return `backup restored into ${db.name} and matches production row for row; +${applied} migrations, re-run no-op, no data lost, new image healthy on the copy; dropped`;
        } finally {
          await db.drop();
        }
      });

      await step("prod", async () => {
        prodTouched = true;
        const { applied } = await runMigrations(envUrl("production"), { migrationsFolder: migrations });
        await ensureDeployLock("the app-prod swap");
        await swapApp("app-prod", sha, prefix);
        await waitHealthy(APP["app-prod"].url, sha);
        await smokeTest(APP["app-prod"].url, APP["app-prod"].env, sha, prefix, src);
        return `production migrated (+${applied}), app-prod on ${imageRef(sha)}, smoke passed on :3200`;
      });
    }
  } catch (err) {
    log(`✘ ${current} failed: ${err instanceof Error ? err.message : String(err)}`);
    if (prodTouched) await recoverProduction(prevProd, backupFile, log, prefix);
    else log("production untouched: the failure came before the prod step");
    finish("failed");
    return 1;
  } finally {
    unregisterInterrupt();
    unregisterWork();
    rmSync(work, { recursive: true, force: true });
  }
  finish("ok");
  return 0;
}

export class DeployLockLostError extends Error {}

/**
 * Throws unless this process still holds the deploy lock. lock.ts holds it on one Postgres connection, and if that
 * connection drops the lock is gone (another run may already hold it), so every shared-state step checks first.
 */
async function ensureDeployLock(before: string): Promise<void> {
  if (!(await lockHeldByThisProcess("deploy"))) {
    throw new DeployLockLostError(`deploy lock lost before ${before}; aborting (another run may hold it now)`);
  }
}

/** After a failure in the prod step: put the previous image back. The database is never restored automatically. */
async function recoverProduction(prevProd: string, backupFile: string, log: (m: string) => void, prefix: string) {
  const now = shaOfImage(await runningImage("app-prod"));
  const lockHeld = await lockHeldByThisProcess("deploy").catch(() => false);
  if (!lockHeld) log("!! the deploy lock is no longer ours, so app-prod is NOT swapped back (another run may own production now). Check `pnpm pipeline status`.");
  else if (!prevProd) log("no previous production image to swap back to (first deploy); app-prod left as is");
  else if (now === prevProd) log(`app-prod still runs the previous image ${imageRef(prevProd)}; nothing to swap back`);
  else {
    try {
      await swapApp("app-prod", prevProd, prefix);
      await waitHealthy(APP["app-prod"].url, prevProd);
      log(`rolled app-prod back to ${imageRef(prevProd)} (healthy)`);
    } catch (err) {
      log(`!! swapping app-prod back to ${imageRef(prevProd)} FAILED: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  log("The database was NOT restored: expand/contract migrations keep the previous version working.");
  if (backupFile) {
    log("Only if production data must be restored, a human runs:");
    log(`  docker compose -f ${paths().compose} exec -T db-prod sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < ${backupFile}`);
  }
}

export const rollback = () => underDeployLock(rollbackLocked);

async function rollbackLocked(): Promise<number> {
  const current = shaOfImage(await runningImage("app-prod"));
  // Never roll production onto a commit that isn't on origin/main (e.g. a pre-review branch deploy).
  const target = rollbackTarget(readHistory(), current, onOriginMain);
  const { t0, log, prefix } = makeLogger(`rollback ${current || "none"}`);
  if (!target) {
    console.error(
      `nothing to roll back to: no successful deploy of an origin/main commit older than the running ${current ? imageRef(current) : "(no app-prod)"} in ${paths().deploys}`,
    );
    return 1;
  }
  let result: DeployRecord["result"] = "failed";
  let failedStep = "";
  try {
    log(`app-prod ${imageRef(current)} → ${imageRef(target)}`);
    if (!(await imageExists(imageRef(target)))) throw new Error(`image ${imageRef(target)} no longer exists locally`);
    failedStep = "swap";
    await swapApp("app-prod", target, prefix);
    await waitHealthy(APP["app-prod"].url, target);
    failedStep = "smoke";
    await smokeTest(APP["app-prod"].url, APP["app-prod"].env, target, prefix);
    failedStep = "";
    result = "ok";
    log(`ROLLED BACK app-prod to ${imageRef(target)}; smoke passed on :3200. The database was not changed.`);
    return 0;
  } catch (err) {
    log(`✘ rollback failed: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  } finally {
    const durationS = Math.round((Date.now() - t0) / 1000);
    appendHistory({ time: new Date(t0).toISOString(), action: "rollback", sha: target, result, durationS, prevSha: current, failedStep, note: "" });
  }
}

/** Entry for `pnpm pipeline deploy|rollback`. */
export async function deployCommand(cmd: "deploy" | "rollback", args: readonly string[]): Promise<number> {
  return cmd === "deploy" ? deploy({ allowBranch: args.includes("--allow-branch") }) : rollback();
}
