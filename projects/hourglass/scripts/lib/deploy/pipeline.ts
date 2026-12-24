// `pnpm pipeline deploy` and `pnpm pipeline rollback`. The steps and their safety rules are in docs/operations.md.
//
// Race safety: both commands hold the exclusive `deploy` lock (scripts/lib/lock.ts) for their whole run, and refuse
// at once, changing nothing, when another process holds it. A deploy pins the commit it started from: the image,
// the migrations, the rehearsal and the smoke suite all come from `git archive <sha>`, so commits landing on main
// mid-deploy, or edits to the working tree, can't leak in.
//
// Each environment runs only the reviewed tip of its branch (TEAM.md → Code flow: ticket → dev → testing → main):
// `deploy --env production` ships a clean `main` tip that is on origin/main through testing to production; `--env testing`
// ships a clean `testing` tip that is on origin/testing to testing only, and with `--allow-branch` any other commit.
//
// Losing the lock or getting a signal stops the run safely (guard.ts): running commands are killed and awaited, then
// production is swapped back if this run had touched it, and only then is the lock released. Every irreversible step
// is preceded by `lock.assertHeld()`.
//
// A deploy also needs the deploy test chain to have passed on its tree (../deploy-tests-gate.ts). That gate runs before
// the lock, so it never holds up a rollback.
//
// The pipeline migrates by calling runMigrations directly, after the backup and the rehearsal. It does not go through
// `pnpm db:migrate` and does not set HOURGLASS_DEPLOY.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { registerCleanup } from "../cleanup";
import { DeployTestsFailed, deployTestsDeps, ensureDeployTests } from "../deploy-tests-gate";
import { PROJECT_ROOT, maskSecrets } from "../env";
import type { ApplyOptions } from "../migrate";
import { DEPLOY_LOCK, type Lock, LockBusyError, acquireLock } from "../lock";
import {
  backupProduction,
  createRehearsalDb,
  boundedFacts,
  productionDb,
  withSql,
  envUrl,
  migrationState,
  backfillRerunProblems,
  pendingMigrations,
  restoreIntoTesting,
  runMigrations,
  sweepRehearsalDbs,
  tableCounts,
  testingDbUrlInNetwork,
} from "./database";
import { type Contract, choiceWithin, contractsAt, databaseContracts, releaseRefusal, unmetContract } from "./contract-floor";
import { applyLiveMemory } from "./db-container";
import { assertDbTarget } from "../../../src/db/target-guard";
import { TESTING_SERVER_DB } from "../db-targets";
import {
  APP,
  type AppTarget,
  OldAppError,
  assertPortOwned,
  bootCheck,
  buildImage,
  dockerRead,
  composeArgs,
  imageExists,
  imageRef,
  publicUrlOf,
  smokeTest,
  startThrowawayApp,
  swapApp,
  swapFailureHint,
  sweepRegressionContainers,
  sweepRehearsalContainers,
  waitHealthy,
  waitHealthyAll,
} from "./docker";
import { must } from "./exec";
import { type CheckpointKind, DEPLOY_SETTLE_MS, guardRun, notPutBackAdvice, swapBack } from "./guard";
import { type OldAppDeps, type OldAppTarget, preflightChecks, readOldApp } from "./old-app";
import { projectAtRef } from "./project-dir";
import { RegressionError, regressionLine, regressionTest } from "./regression";
import { confirmRollback, rollbackSummary, terminal } from "./rollback-prompt";
import { settingsRefusal } from "./settings-file";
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
  restartTarget,
  parseRecords,
  RELEASE_BRANCH,
  deployBlockedReason,
  deployedBy,
  type DeployTarget,
  rehearsalDbName,
  type RollbackChoice,
  namedNote,
  rollbackEndedAt,
  tagOf,
  testHookRefusal,
  testHooksSet,
} from "./history";

export const EXIT_BUSY = 75; // EX_TEMPFAIL: another deploy holds the lock; try again later.

const git = (...args: string[]) => execFileSync("git", args, { cwd: PROJECT_ROOT, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
const gitOk = (...args: string[]) => spawnSync("git", args, { cwd: PROJECT_ROOT, stdio: "ignore" }).status === 0;

/** Whether origin/main contains the commit (the commit object must exist locally; unknown commits are not on it). */
const onOrigin = (sha: string, branch: string) => gitOk("merge-base", "--is-ancestor", sha, `origin/${branch}`);
const onOriginMain = (sha: string) => onOrigin(sha, "main");

/** The project folder in the main checkout: deploy records and backups are shared by every worktree, like the locks. */
export function sharedProjectDir(): string {
  const common = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  return join(dirname(common), git("rev-parse", "--show-prefix"));
}

export const paths = () => {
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
async function underDeployLock(fn: (lock: Lock) => Promise<number>): Promise<number> {
  let lock: Lock;
  try {
    lock = await acquireLock(DEPLOY_LOCK);
  } catch (err) {
    if (err instanceof LockBusyError) {
      console.error(busyMessage(err.holder));
      return EXIT_BUSY;
    }
    throw err;
  }
  // Not withLock: on a lost lock it rejects at once, while this run must first kill its children and swap production
  // back. lock.signal reaches every child through guardRun instead.
  try {
    return await fn(lock);
  } finally {
    await lock.release();
  }
}

const INJECT = process.env.HOURGLASS_DEPLOY_FAIL_AT; // test hook: fail right after the named step's work

const productionSettingsRefusal = () => settingsRefusal(join(PROJECT_ROOT, ".env.production"), join(sharedProjectDir(), ".env.production"));
const oldAppDeps: OldAppDeps = { commitKnown: (sha) => gitOk("cat-file", "-e", `${sha}^{commit}`) };
const dirtyTree = () => git("status", "--porcelain", "--untracked-files=no", "--", ".") !== "";

const productionTarget = (firstDeploy: boolean): ProdTarget => ({
  label: "production", app: APP["app-prod"], db: productionDb(), backupsDir: paths().backups, restoreHint: true,
  firstDeploy, lastServed: restartTarget(readHistory()), records: readHistory, eligible: onOriginMain,
});

/** Whether a rollback to `sha` would be accepted: what preflight may name as the version to put back. */
function fits(sha: string, recorded: number, log: (m: string) => void): boolean {
  try {
    return recorded > 0 && !unmetContract(sha, contractsAt("origin/main", recorded));
  } catch (err) {
    // No command is named either way, so say why: it may only need `git fetch origin`.
    log(`${tagOf(sha)} can't be checked against the database: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

/** A deploy's first checks: what production runs is proven, and it fits every migration of `release` (CLK-361). */
async function checkedPreflight(testing: AppTarget | null, prod: ProdTarget | null, release: string, log: (m: string) => void) {
  const before = await preflightChecks(testing, prod, log, { ...oldAppDeps, fits: (sha, recorded) => fits(sha, recorded, log) });
  if (!prod) return before;
  let why: string | null;
  try {
    const images = await localImages();
    const eligible = (sha: string) => prod.eligible(sha) && images.includes(tagOf(sha));
    why = releaseRefusal({ release, running: before.prevProd, firstDeploy: prod.firstDeploy, records: prod.records(), eligible });
  } catch (err) {
    why = `the running version can't be checked against the release: ${err instanceof Error ? err.message : String(err)}. Nothing was changed.`;
  }
  if (why) throw new OldAppError(why);
  return before;
}

const localImages = async () => (await dockerRead(["images", "hourglass", "--format", "{{.Tag}}"])).split("\n");

/** `pipeline preflight`: the first checks of a production deploy, on their own. Only reads, and takes no lock. */
export async function preflightCommand(): Promise<number> {
  const { log } = makeLogger("preflight");
  try {
    const refusal = dirtyTree() ? "tracked files have uncommitted changes" : productionSettingsRefusal();
    if (refusal) throw new Error(refusal);
    log(`commit ${git("rev-parse", "HEAD")}`);
    log(`✔ ${(await checkedPreflight(APP["app-test"], productionTarget(false), git("rev-parse", "HEAD"), log)).summary}`);
    return 0;
  } catch (err) {
    log(`✘ a production deploy would stop here: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

export type DeployOptions = { env: DeployTarget; allowBranch?: boolean; firstDeploy?: boolean };

/** HEAD with the refusals that need no lock. Prints why and returns null when it may not be deployed. Runs again under the lock: the deploy tests take minutes. */
function pinRelease(opts: DeployOptions): { sha: string; branch: string; blocked: string | null; target: DeployTarget; want: string } | null {
  const sha = git("rev-parse", "HEAD");
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  const dirty = dirtyTree();
  if (dirty) {
    console.error(`refusing to deploy: tracked files under ${PROJECT_ROOT} have uncommitted changes`);
    return null;
  }
  const target = opts.env;
  const settings = target === "production" ? productionSettingsRefusal() : null;
  if (settings) {
    console.error(`refusing to deploy to production: ${settings}. Nothing was changed.`);
    return null;
  }
  const want = RELEASE_BRANCH[target];
  const blocked = deployBlockedReason({
    target,
    branch,
    dirty,
    sha,
    originTip: gitOk("rev-parse", "--verify", "--quiet", `origin/${want}`) ? git("rev-parse", `origin/${want}`) : "",
  });
  if (blocked && !opts.allowBranch) {
    const hint =
      target === "production" && branch === RELEASE_BRANCH.testing
        ? "`pnpm pipeline deploy-testing` ships the testing branch to testing."
        : "`pnpm run pipeline deploy --env testing --allow-branch` ships it to testing only.";
    console.error(`refusing to deploy ${tagOf(sha)} to ${target}: ${blocked}. ${hint}`);
    return null;
  }
  return { sha, branch, blocked, target, want };
}

export async function deploy(opts: DeployOptions): Promise<number> {
  const target = opts.env;
  const refusal = testHookRefusal(testHooksSet(process.env), target, opts.allowBranch === true);
  if (refusal) {
    console.error(`refusing to deploy to ${target}: ${refusal}. Nothing was changed.`);
    return 1;
  }
  const release = pinRelease(opts);
  if (!release) return 1;
  let proof: string;
  try {
    proof = await ensureDeployTests(release.sha, deployTestsDeps(makeLogger(`deploy ${tagOf(release.sha)}`).log));
  } catch (err) {
    if (!(err instanceof DeployTestsFailed)) throw err;
    console.error(`refusing to deploy ${tagOf(release.sha)}: ${err.message}. Nothing was changed.`);
    return 1;
  }
  return underDeployLock((lock) => deployLocked(lock, { ...opts, pinnedSha: release.sha, testsNote: `deploy tests: ${proof}` }));
}

async function deployLocked(lock: Lock, opts: DeployOptions & { pinnedSha: string; testsNote: string }): Promise<number> {
  // 0. Pin the commit. Everything below uses `sha`, never HEAD or main again.
  const head = git("rev-parse", "HEAD");
  if (head !== opts.pinnedSha) {
    console.error(`refusing to deploy: HEAD moved during the deploy tests (${tagOf(opts.pinnedSha)} → ${tagOf(head)})`);
    return 1;
  }
  const release = pinRelease(opts);
  if (!release) return 1;
  const { sha, branch, blocked, target, want } = release;
  const testingOnly = target === "testing" || blocked !== null;
  return runDeploy(lock, {
    sha,
    branch,
    action: testingOnly ? "test-deploy" : "deploy",
    banner: testingOnly ? ` · TESTING ONLY${blocked ? `: ${blocked}` : ` (${want} → testing)`}` : "",
    note: [blocked ? `testing only: ${blocked}` : "", opts.testsNote].filter(Boolean).join("; "),
    testing: { app: APP["app-test"], dbUrl: envUrl("testing") },
    production: testingOnly ? null : productionTarget(opts.firstDeploy === true),
    record: appendHistory,
    settleMs: DEPLOY_SETTLE_MS,
  });
}

/** What the deploy treats as production. The real one is app-prod on db-prod; tests pass a stand-in on testing. */
export type ProdTarget = OldAppTarget & {
  backupsDir: string;
  restoreHint: boolean;
  /** The deploy records, and the versions a `--to` may take: what a refused release can offer to put back. */
  records: () => DeployRecord[];
  eligible: (sha: string) => boolean;
};

export type DeployPlan = {
  sha: string;
  branch: string;
  action: DeployAction;
  banner: string;
  note: string;
  /** Step 2's app and database (app-test on the testing DB), or null to skip it. */
  testing: { app: AppTarget; dbUrl: string } | null;
  /** Steps 3–5, or null for a testing-only deploy. */
  production: ProdTarget | null;
  record: (r: DeployRecord) => void;
  /** How long after acquiring the lock an irreversible step may first start (guard.ts). Stand-ins with a private lock pass 0. */
  settleMs: number;
};

// Test hook: HOURGLASS_DEPLOY_SLOW_PHASE=<build|regression|backup|rehearsal|migrate|swap|smoke> holds that phase in flight for
// HOURGLASS_DEPLOY_SLOW_S seconds (default 30) so a test can stop the run there. "migrate" holds an uninterruptible
// in-process database call (like a real migration); "swap" holds after the container has already changed.
const SLOW_PHASE = process.env.HOURGLASS_DEPLOY_SLOW_PHASE ?? "";
const SLOW_S = process.env.HOURGLASS_DEPLOY_SLOW_S ?? "30";

/** Runs the deploy steps under `lock`. Exported for tests; `pnpm pipeline deploy` reaches it only through the gate. */
export async function runDeploy(lock: Lock, plan: DeployPlan): Promise<number> {
  const { sha, branch, action, production: prod } = plan;
  const { t0, log, prefix } = makeLogger(`deploy ${tagOf(sha)}`);
  log(`pinned ${sha} (branch ${branch})${plan.banner}`);
  const slow = async (phase: string, dbUrl?: string) => {
    if (SLOW_PHASE !== phase || !/^\d+$/.test(SLOW_S)) return;
    log(`(test hook) holding ${phase} for ${SLOW_S}s`);
    if (dbUrl) await withSql(dbUrl, (sql) => sql`select pg_sleep(${Number(SLOW_S)})`);
    else await must("sleep", [SLOW_S]);
  };
  let prevProd = "";
  let prevTest = "";

  const work = mkdtempSync(join(tmpdir(), `hourglass-deploy-${tagOf(sha)}-`));
  const unregisterWork = registerCleanup(() => rmSync(work, { recursive: true, force: true }));
  const src = join(work, "src");
  const migrations = join(src, "drizzle");
  let failedStep = "";
  let backupFile = "";
  let backupCounts: TableCounts = {};
  let migrated = false;
  let swapStarted = false;
  let testSwapStarted = false;
  let recorded = false;
  let regressionNote = "";
  // Test hook: HOURGLASS_DEPLOY_BREAK_SMOKE=1 makes the smoke suite expect another commit, so it genuinely fails.
  const smokeSha = process.env.HOURGLASS_DEPLOY_BREAK_SMOKE === "1" ? "0".repeat(12) : sha;

  const finish = (result: DeployRecord["result"], extra = "") => {
    if (recorded) return;
    recorded = true;
    const durationS = Math.round((Date.now() - t0) / 1000);
    const note = [plan.note, extra].filter(Boolean).join("; ");
    plan.record({ time: new Date(t0).toISOString(), action, sha, result, durationS, prevSha: prod ? prevProd : prevTest, failedStep, note, branch });
    // A failure names its step and reason on this last line, so a caller that keeps only the tail of the output (CD's note) still sees the failing spec.
    log(result === "ok" ? `${prod ? "DEPLOYED" : "DEPLOYED TO TESTING"} ${tagOf(sha)} in ${durationS}s` : `DEPLOY FAILED ${tagOf(sha)} at ${failedStep}${extra ? `: ${extra}` : ""} (${durationS}s)`);
  };
  // Lock lost or SIGINT/SIGTERM/SIGHUP: the stop is sticky, children are killed, nothing new starts, and the catch
  // below puts production back before the lock is released (guard.ts).
  const guard = guardRun(lock, log, { settleMs: plan.settleMs });
  // Per-migration timing; the rehearsal's lines are the measured build times that later index tickets cite.
  const migrationLog: ApplyOptions = {
    onApplied: (m) => log(`  ${m.tag} ${m.kind} ${m.ms}ms (attempts ${m.attempts})`),
    onRetry: (tag, attempt, err) => log(`  ${tag} attempt ${attempt} hit a lock timeout (${err.message}); retrying`),
  };

  let current = "";
  const step = async (name: string, fn: () => Promise<string | void>, kind: CheckpointKind = "irreversible") => {
    const s = Date.now();
    current = name;
    failedStep = name; // until it succeeds, so a stop reports the step it hit
    await guard.checkpoint(kind);
    log(`▶ ${name}`);
    const summary = await fn();
    if (INJECT === name) throw new Error(`injected failure after step "${name}" (HOURGLASS_DEPLOY_FAIL_AT)`);
    failedStep = "";
    log(`✔ ${name} (${((Date.now() - s) / 1000).toFixed(1)}s)${summary ? `: ${summary}` : ""}`);
  };

  try {
    await step("preflight", async () => {
      const before = await checkedPreflight(plan.testing?.app ?? null, prod, sha, log);
      ({ prevProd, prevTest } = before);
      // Leftovers of crashed runs. A rehearsal copy whose owner is still alive is never touched.
      const swept = await sweepRehearsalDbs();
      const sweptContainers = (await sweepRehearsalContainers(swept.live)) + (await sweepRegressionContainers());
      if (swept.dropped.length || sweptContainers) log(`swept leftovers of crashed runs: ${swept.dropped.length} databases, ${sweptContainers} containers`);
      return before.summary;
    }, "pre-build");

    await step("build", async () => {
      await slow("build");
      mkdirSync(src);
      const subdir = git("rev-parse", "--show-prefix").replace(/\/$/, "");
      await must("git", ["archive", "--format=tar", `--output=${join(work, "src.tar")}`, `${sha}:${subdir}`], { cwd: git("rev-parse", "--show-toplevel") });
      await must("tar", ["-xf", join(work, "src.tar"), "-C", src]);
      const built = await buildImage(sha, src, prefix);
      // The smoke suite runs from the pinned tree; it borrows this checkout's installed dependencies.
      symlinkSync(join(PROJECT_ROOT, "node_modules"), join(src, "node_modules"), "dir");
      return built ? `built ${imageRef(sha)}` : `${imageRef(sha)} already exists, reused (idempotent)`;
    }, "pre-build");

    const testEnv = plan.testing;
    if (testEnv) {
      const testApp = testEnv.app;
      // The full e2e suite against the release image on a throwaway ci_* database: red, refused or stopped here throws
      // before hourglass_test, app-test or production is touched.
      await step(
        "regression",
        async () => {
          await slow("regression");
          const r = await regressionTest(sha, src, {
            migrations,
            echo: prefix,
            signal: guard.signal,
            artifactsRoot: join(sharedProjectDir(), ".ai-setup", "runs", "deploy-regression"),
            broken: process.env.HOURGLASS_DEPLOY_BREAK_REGRESSION === "1",
            only: process.env.HOURGLASS_DEPLOY_REGRESSION_SPEC || undefined,
          });
          if (r.only) regressionNote = `regression (only ${r.only})`;
          return regressionLine(r, imageRef(sha));
        },
        "irreversible",
      );

      await step("test", async () => {
        assertDbTarget(testEnv.dbUrl, TESTING_SERVER_DB);
        if (testApp.kind === "compose") log(await applyLiveMemory(composeArgs(testApp), "db-test", log));
        const { applied } = await runMigrations(testEnv.dbUrl, { migrationsFolder: migrations, ...migrationLog });
        await guard.checkpoint();
        testSwapStarted = true; // from here a failure (e.g. the smoke) swaps the testing app back, like production
        await swapApp(testApp, sha, prefix);
        await waitHealthyAll(testApp, sha);
        await smokeTest(publicUrlOf(testApp), testApp.env, smokeSha, prefix, src);
        return `testing migrated (+${applied}), ${testApp.name} on ${imageRef(sha)}, smoke passed on ${publicUrlOf(testApp)}`;
      });
    }

    if (prod) {
      await step("backup", async () => {
        await slow("backup");
        mkdirSync(prod.backupsDir, { recursive: true, mode: 0o700 });
        backupFile = join(prod.backupsDir, backupName(new Date(), sha));
        await guard.checkpoint();
        backupCounts = await backupProduction(backupFile, prod.db);
        const rows = Object.values(backupCounts).reduce((a, b) => a + b, 0);
        return `${backupFile} (${(statSync(backupFile).size / 1024).toFixed(1)} KiB, mode 600; snapshot of ${Object.keys(backupCounts).length} tables / ${rows} rows)`;
      });

      await step("rehearsal", async () => {
        await slow("rehearsal");
        const db = await createRehearsalDb(rehearsalDbName(sha));
        try {
          // The backup is verified by restoring it: the copy must hold exactly production's rows at backup time.
          await restoreIntoTesting(backupFile, db.name);
          const restored = await tableCounts(db.url);
          const mismatches = countMismatches(backupCounts, restored);
          if (mismatches.length) throw new Error(`backup does not restore to ${prod.label}'s data: ${mismatches.join("; ")}`);
          // Old backups go only once the new one is proven to restore.
          const pruned = backupsToPrune(readdirSync(prod.backupsDir));
          for (const f of pruned) rmSync(join(prod.backupsDir, f));
          if (pruned.length) log(`backup verified; pruned ${pruned.length} old backup(s), keeping the newest 10`);
          const pending = await pendingMigrations(db.url, migrations);
          const { applied } = await runMigrations(db.url, { migrationsFolder: migrations, ...migrationLog });
          const again = await runMigrations(db.url, { migrationsFolder: migrations });
          if (again.applied !== 0) throw new Error(`migrations are not idempotent: a second run applied ${again.applied}`);
          const state = await migrationState(db.url, migrations);
          if (state.recorded < state.inJournal) throw new Error(`only ${state.recorded} of ${state.inJournal} migrations recorded`);
          const problems = dataLossProblems(restored, await tableCounts(db.url));
          if (problems.length) throw new Error(`migration loses data: ${problems.join("; ")}`);
          const health = await bootCheck(sha, db.name, testingDbUrlInNetwork(db.name));
          if (health.db !== "ok" || health.version !== tagOf(sha)) throw new Error(`new image unhealthy on the copy: ${JSON.stringify(health)}`);
          const notIdempotent = await backfillRerunProblems(db.url, pending);
          if (notIdempotent.length) throw new Error(notIdempotent.join("; "));
          const oldApp = await rehearseOldApp(prevProd, prod.firstDeploy, db.name, work, prefix, log);
          return `backup restored into ${db.name} and matches ${prod.label} row for row; +${applied} migrations, re-run no-op, no data lost, new image healthy on the copy; ${oldApp}; dropped`;
        } finally {
          await db.drop();
        }
      });

      await step("prod", async () => {
        // Before production is touched: another process on the address a browser dials for the name would get every request.
        await assertPortOwned(prod.app);
        log(`migrating ${prod.label}`);
        migrated = true; // from here a stop reports that the database may have been migrated
        // A migration can't be killed, and a stop doesn't interrupt the runner's lock-timeout retries: it waits for the
        // current attempt to finish (commit or roll back; a concurrent build runs outside a transaction).
        await slow("migrate", prod.db.url);
        const { applied } = await runMigrations(prod.db.url, { migrationsFolder: migrations, ...migrationLog });
        // The last point of no return: nothing swaps once the run is stopped or the lock is gone.
        await guard.checkpoint();
        log(`swapping ${prod.app.name}`);
        swapStarted = true;
        await swapApp(prod.app, sha, prefix);
        await slow("swap");
        await waitHealthyAll(prod.app, sha);
        log("smoke-testing");
        await slow("smoke");
        await smokeTest(publicUrlOf(prod.app), prod.app.env, smokeSha, prefix, src);
        return `${prod.label} migrated (+${applied}), ${prod.app.name} on ${imageRef(sha)}, smoke passed on ${publicUrlOf(prod.app)}`;
      });
    }
  } catch (err) {
    const stopped = guard.stopReason();
    log(`✘ ${current} ${stopped ? `stopped (${stopped})` : "failed"}: ${err instanceof Error ? err.message : String(err)}`);
    await guard.recover(async () => {
      // The testing app goes back to its previous image too; its migrations stay (expand-only).
      if (current === "test" && plan.testing && testSwapStarted) await swapBack(plan.testing.app, prevTest, log, prefix);
      if (current === "regression") log("testing and production untouched: the regression runs before either, so both still serve their previous images");
      else if (!prod || current !== "prod") log(`${prod?.label ?? "production"} untouched: the run ended before the prod step`);
      else if (!swapStarted) log(`${prod.app.name} was never swapped: it still serves ${imageRef(prevProd)}`);
      else await swapBack(prod.app, prevProd, log, prefix);
      if (prod && migrated) printRestoreHint(backupFile, log, prod.restoreHint);
    });
    const appInStep = current === "test" ? plan.testing?.app : current === "prod" ? prod?.app : undefined;
    const hint = appInStep ? swapFailureHint(err, Number(new URL(appInStep.url).port)) : null;
    finish("failed", stopped ? `${stopped} during ${current}` : err instanceof RegressionError || err instanceof OldAppError ? err.message : (hint ?? ""));
    return 1;
  } finally {
    guard.end();
    unregisterWork();
    rmSync(work, { recursive: true, force: true });
  }
  finish("ok", regressionNote);
  return 0;
}

/** The project's folder at `sha`: it may have been another one then (CLK-53 renamed projects/clockify). */
const projectDirOf = (sha: string) => projectAtRef(PROJECT_ROOT, sha).dir;

/** git archive <sha>:<project dir at sha> into work/<name>, symlink this checkout's node_modules; returns the dir. */
export async function prepareSmokeTree(sha: string, work: string, name: string): Promise<string> {
  const dir = join(work, name);
  mkdirSync(dir);
  const top = git("rev-parse", "--show-toplevel");
  const subdir = projectDirOf(sha);
  const tar = join(work, `${name}.tar`);
  await must("git", ["archive", "--format=tar", `--output=${tar}`, subdir ? `${sha}:${subdir}` : sha], { cwd: top });
  await must("tar", ["-xf", tar, "-C", dir]);
  symlinkSync(join(PROJECT_ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  return dir;
}

/** The database is never restored automatically: expand/contract migrations keep the previous version working. */
/**
 * Expand → migrate → contract, proven: the image production runs now serves the migrated copy and passes its own
 * commit's smoke suite, writes included, before production is touched. Only a declared first deploy has no old app to prove.
 */
export async function rehearseOldApp(prevSha: string, firstDeploy: boolean, dbName: string, work: string, echo: string, log: (m: string) => void): Promise<string> {
  if (!prevSha && firstDeploy) return "declared first deploy, so no old app to rehearse";
  if (!prevSha) throw new OldAppError("no old app to rehearse, and nobody declared a first deploy");
  const oldSrc = await prepareSmokeTree(prevSha, work, "old-src");
  const app = await startThrowawayApp(prevSha, dbName, testingDbUrlInNetwork(dbName), "rehearsal");
  try {
    await waitHealthy(app.url, prevSha);
    log(`old app ${imageRef(prevSha)} up on the migrated copy at ${app.url}; running its smoke`);
    try {
      await smokeTest(app.url, "rehearsal", prevSha, echo, oldSrc, true);
    } catch (err) {
      throw new Error(`old app ${imageRef(prevSha)} fails its smoke on the migrated schema, so production would break between migrate and swap: ${err instanceof Error ? err.message : err}`);
    }
    return `old app ${imageRef(prevSha)} passed its smoke on the migrated copy`;
  } finally {
    await app.stop();
  }
}

function printRestoreHint(backupFile: string, log: (m: string) => void, forProduction: boolean) {
  log("The database was NOT restored: expand/contract migrations keep the previous version working.");
  if (backupFile && forProduction) {
    log("Only if production data must be restored, a human runs:");
    log(`  docker compose -f ${paths().compose} exec -T db-prod sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < ${backupFile}`);
  }
}

export type RollbackDeps = {
  prepareSmokeTree: (sha: string) => Promise<string>;
  checkpoint: () => Promise<void>;
  assertPortOwned: () => Promise<void>;
  onSwap: () => void;
  swap: (sha: string) => Promise<void>;
  waitHealthy: (sha: string) => Promise<unknown>;
  smoke: (sha: string, root: string) => Promise<void>;
  step: (name: "export" | "swap" | "smoke") => void;
};

/**
 * prepare(target) → checkpoint → assertPortOwned → onSwap → swap → waitHealthy → smoke(target, tree). The target's own tree is
 * exported before anything changes, so a failed export leaves production alone, and its smoke suite is the one that knows
 * which CSP mode (and everything else) the target image should serve.
 */
export async function rollbackSteps(target: string, deps: RollbackDeps): Promise<void> {
  deps.step("export");
  const tree = await deps.prepareSmokeTree(target);
  deps.step("swap");
  await deps.checkpoint();
  await deps.assertPortOwned();
  deps.onSwap();
  await deps.swap(target);
  await deps.waitHealthy(target);
  deps.step("smoke");
  await deps.smoke(target, tree);
}

/** What a rollback runs on. The real one is app-prod; tests pass a stand-in. `to`: the commit a person named and confirmed. */
export type RollbackPlan = {
  app: AppTarget;
  to?: string;
  records: () => DeployRecord[];
  eligible: (sha: string) => boolean;
  /** The contract migrations the database has, which the target must fit. Read on every choice (CLK-361). */
  contracts: () => Promise<Contract[]>;
  /** Whether docker lists the version's image, when `eligible` doesn't already ask. */
  imaged?: (sha: string) => boolean;
  record: (r: DeployRecord) => void;
  settleMs: number;
  /** What the person saw at the prompt. */
  confirmed?: { current: string; tested: boolean };
};

const refuseRollback = (why: string) => console.error(maskSecrets(`refusing to roll back: ${why}`));

/** Reads production and picks the target, or prints why not and returns null. */
async function chooseRollback({ app, to, records, eligible, contracts, imaged, confirmed }: RollbackPlan) {
  const read = await readOldApp(app);
  const current = "sha" in read ? read.sha : "";
  const reason = "reason" in read ? read.reason : `no ${app.name} container`;
  let choice: RollbackChoice;
  try {
    choice = choiceWithin(await contracts(), records(), { current, reason }, to, eligible, undefined, imaged);
  } catch (err) {
    choice = { refuse: `the version can't be checked against the database: ${err instanceof Error ? err.message : String(err)}. Nothing was changed.` };
  }
  if ("refuse" in choice) return refuseRollback(choice.refuse), null;
  if (confirmed && (confirmed.current !== current || confirmed.tested !== choice.tested)) {
    return refuseRollback("production changed since you confirmed. Nothing was changed. Run the command again."), null;
  }
  return { current, reason, ...choice };
}

/** Shows a person what `--to` would do and waits for a typed yes. Read-only, before the lock. */
async function confirmNamedRollback(plan: RollbackPlan): Promise<RollbackPlan["confirmed"]> {
  const chosen = await chooseRollback(plan);
  if (!chosen) return undefined;
  const recorded = await boundedFacts(productionDb().url).then((f) => f.recorded, () => null);
  const journal = JSON.parse(git("show", `${chosen.target}:${join(projectDirOf(chosen.target), "drizzle/meta/_journal.json")}`)) as { entries: unknown[] };
  if (await confirmRollback(rollbackSummary({ ...chosen, recorded, builtFor: journal.entries.length }), terminal())) return chosen;
  console.error("not confirmed. Nothing was changed.");
  return undefined;
}

export async function rollback({ to }: { to?: string }): Promise<number> {
  if (to && !terminal().isTTY) {
    refuseRollback("--to needs a person at a terminal. Nothing was changed.");
    return 2;
  }
  const refusal = testHookRefusal(testHooksSet(process.env), "production", false) ?? productionSettingsRefusal();
  if (refusal) {
    refuseRollback(`${refusal}. Nothing was changed.`);
    return 1;
  }
  // Never roll production onto a commit that isn't on origin/main (e.g. a pre-review branch deploy).
  const contracts = () => databaseContracts(productionDb().url, "origin/main", readHistory(), (m) => console.log(maskSecrets(`[rollback] ${m}`)));
  const plan: RollbackPlan = { app: APP["app-prod"], to, records: readHistory, eligible: onOriginMain, contracts, record: appendHistory, settleMs: DEPLOY_SETTLE_MS };
  // Without `--to` a list that can't be read stops nothing: the images only narrow what a refusal names.
  const images = await localImages().catch((err: Error) => (to ? refuseRollback(`${err.message}. Nothing was changed.`) : undefined));
  if (images) plan.imaged = (sha) => images.includes(tagOf(sha));
  if (to) {
    if (!images) return 1;
    plan.eligible = (sha) => onOriginMain(sha) && images.includes(tagOf(sha));
    plan.confirmed = await confirmNamedRollback(plan);
    if (!plan.confirmed) return 1;
  }
  return underDeployLock((lock) => runRollback(lock, plan));
}

/** The rollback itself, under the `deploy` lock. Reads production again: it may have changed since the prompt. */
export async function runRollback(lock: Lock, plan: RollbackPlan): Promise<number> {
  const { app, to } = plan;
  const chosen = await chooseRollback(plan);
  if (!chosen) return 1;
  const { current, reason, target } = chosen;
  const named = to ? namedNote(userInfo().username, tagOf(current) || reason) : "";
  const { t0, log, prefix } = makeLogger(`rollback ${current || "none"}`);
  let result: DeployRecord["result"] = "failed";
  let failedStep = "";
  let note = "";
  // A stop mid-rollback kills the running command; if the swap had started, app-prod goes back to the image it ran
  // before, and a second `pnpm pipeline rollback` picks the same target.
  const guard = guardRun(lock, log, { settleMs: plan.settleMs });
  let swapStarted = false;
  let putBack = false;
  const work = mkdtempSync(join(tmpdir(), "hourglass-rollback-"));
  const unregisterWork = registerCleanup(() => rmSync(work, { recursive: true, force: true }));
  try {
    log(`${app.name} ${current ? imageRef(current) : `(${reason})`} → ${imageRef(target)}`);
    if (!(await imageExists(imageRef(target)))) throw new Error(`image ${imageRef(target)} no longer exists locally`);
    await rollbackSteps(target, {
      prepareSmokeTree: (sha) => prepareSmokeTree(sha, work, "target-src"),
      checkpoint: () => guard.checkpoint(),
      onSwap: () => void (swapStarted = true),
      assertPortOwned: () => assertPortOwned(app),
      swap: (sha) => swapApp(app, sha, prefix),
      waitHealthy: (sha) => waitHealthyAll(app, sha),
      smoke: (sha, root) => smokeTest(publicUrlOf(app), app.env, sha, prefix, root),
      step: (name) => void (failedStep = name),
    });
    failedStep = "";
    result = "ok";
    log(`ROLLED BACK ${app.name} to ${imageRef(target)}; smoke passed on ${publicUrlOf(app)}. The database was not changed.`);
    return 0;
  } catch (err) {
    note = guard.stopReason();
    log(`✘ rollback ${note ? `stopped (${note})` : "failed"}: ${err instanceof Error ? err.message : String(err)}`);
    if (failedStep === "export") log("production was NOT touched and still serves the current image; docs/operations.md, \"A rollback that stops at export\", says what to do.");
    if (note && swapStarted && !current) log(`!! ${app.name} may be down, and what it ran before is unknown. next: ${notPutBackAdvice(app.name, target)}`);
    else if (note && swapStarted) await guard.recover(async () => void (putBack = await swapBack(app, current, log, prefix)));
    failedStep = rollbackEndedAt(failedStep, swapStarted, putBack);
    return 1;
  } finally {
    guard.end();
    unregisterWork();
    rmSync(work, { recursive: true, force: true });
    const durationS = Math.round((Date.now() - t0) / 1000);
    plan.record({ time: new Date(t0).toISOString(), action: "rollback", sha: target, result, durationS, prevSha: current, failedStep, note: [named, note].filter(Boolean).join("; "), branch: RELEASE_BRANCH.production });
  }
}

/**
 * For `pnpm pipeline status`: which commit each deployed environment runs, the branch it was deployed from (from
 * deploys.tsv) and where that commit stands against origin/<branch> now.
 */
export async function deployedVersions(): Promise<string[]> {
  const records = readHistory();
  const lines: string[] = [];
  for (const [env, service] of [["testing", "app-test"], ["production", "app-prod"]] as const) {
    const running = await readOldApp(APP[service]);
    const sha = "sha" in running ? running.sha : "";
    if (!sha) {
      lines.push(`${env.padEnd(12)} ${service}: ${"reason" in running ? `unreadable: ${running.reason}` : "not deployed"}`);
      continue;
    }
    const by = deployedBy(records, env, sha);
    const branch = by?.branch || "";
    let where = "";
    if (branch && gitOk("rev-parse", "--verify", "--quiet", `origin/${branch}`)) {
      const tip = git("rev-parse", `origin/${branch}`);
      where = tip.startsWith(sha) ? `tip of origin/${branch}` : onOrigin(sha, branch) ? `on origin/${branch}, behind its tip ${tagOf(tip)}` : `not on origin/${branch}`;
    } else if (!branch) {
      // Older records carry no branch: say which release branches contain the commit.
      const on = ["main", "testing", "dev"].filter((b) => gitOk("cat-file", "-e", `${sha}^{commit}`) && onOrigin(sha, b));
      where = on.length ? `on origin/${on.join(", origin/")}` : "on no release branch";
    }
    const how = by ? `${by.action} ${by.time.slice(0, 16).replace("T", " ")}Z` : "no record in deploys.tsv";
    lines.push(`${env.padEnd(12)} ${service} ${sha}  branch ${branch || "?"}${where ? ` (${where})` : ""}  · ${how}`);
  }
  return lines;
}
