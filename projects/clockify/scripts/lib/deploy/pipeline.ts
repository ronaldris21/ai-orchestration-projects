// `pnpm pipeline deploy` and `pnpm pipeline rollback`. The steps and their safety rules are in docs/operations.md.
//
// Race safety: both commands hold the exclusive `deploy` lock (scripts/lib/lock.ts) for their whole run, and refuse
// at once, changing nothing, when another process holds it. A deploy pins the commit it started from: the image,
// the migrations and the rehearsal all come from `git archive <sha>`, so commits landing on main mid-deploy, or edits
// to the working tree, can't leak in.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PROJECT_ROOT, maskSecrets } from "../env";
import { LockBusyError, acquireLock } from "../lock";
import {
  createDatabase,
  dropDatabase,
  dumpProduction,
  envUrl,
  migrationState,
  restoreIntoTesting,
  runMigrations,
  sweepRehearsalDbs,
  tableCounts,
  testingDbUrl,
  testingDbUrlInNetwork,
} from "./database";
import {
  APP,
  COMPOSE_FILE,
  type AppService,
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
import { must, run } from "./exec";
import {
  DEPLOYS_HEADER,
  type DeployRecord,
  backupName,
  backupsToPrune,
  busyMessage,
  dataLossProblems,
  formatRecord,
  parseRecords,
  rehearsalDbName,
  rollbackTarget,
  tagOf,
} from "./history";

export const EXIT_BUSY = 75; // EX_TEMPFAIL: another deploy holds the lock; try again later.

const git = (...args: string[]) => execFileSync("git", args, { cwd: PROJECT_ROOT, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();

/** The project folder in the main checkout: deploy records and backups are shared by every worktree, like the locks. */
export function sharedProjectDir(): string {
  const common = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  return join(dirname(common), git("rev-parse", "--show-prefix"));
}

const paths = () => {
  const base = join(sharedProjectDir(), ".ai-setup");
  return { deploys: join(base, "deploys.tsv"), backups: join(base, "backups") };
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

/** Takes the deploy lock, or prints who holds it and returns null. */
function lockOrRefuse(command: string) {
  try {
    return acquireLock("deploy", { command });
  } catch (err) {
    if (err instanceof LockBusyError) {
      console.error(busyMessage(err.holder));
      return null;
    }
    throw err;
  }
}

const INJECT = process.env.HOURGLASS_DEPLOY_FAIL_AT; // test hook: fail right after the named step's work

export type DeployOptions = { allowBranch?: boolean };

export async function deploy(opts: DeployOptions = {}): Promise<number> {
  const lock = lockOrRefuse("pipeline deploy");
  if (!lock) return EXIT_BUSY;
  try {
    return await deployLocked(opts);
  } finally {
    lock.release();
  }
}

async function deployLocked(opts: DeployOptions): Promise<number> {
  // 0. Pin the commit. Everything below uses `sha`, never HEAD or main again.
  const sha = git("rev-parse", "HEAD");
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  const { t0, log, prefix } = makeLogger(`deploy ${tagOf(sha)}`);
  const dirty = git("status", "--porcelain", "--untracked-files=no", "--", ".");
  if (dirty) {
    console.error(`refusing to deploy: tracked files under ${PROJECT_ROOT} have uncommitted changes`);
    return 1;
  }
  if (branch !== "main" && !opts.allowBranch) {
    console.error(`refusing to deploy branch "${branch}": deploy from main (or pass --allow-branch for a pre-merge proof)`);
    return 1;
  }
  log(`pinned ${sha} (branch ${branch})`);
  const prevProd = shaOfImage(await runningImage("app-prod"));
  const note = branch === "main" ? "" : `from branch ${branch}`;

  // We hold the lock, so any rehearsal database or container still around belongs to a deploy that crashed.
  const sweptDbs = await sweepRehearsalDbs();
  const sweptContainers = await sweepRehearsalContainers();
  if (sweptDbs.length || sweptContainers) log(`swept leftovers of a crashed deploy: ${sweptDbs.length} databases, ${sweptContainers} containers`);

  const work = mkdtempSync(join(tmpdir(), `hourglass-deploy-${tagOf(sha)}-`));
  const src = join(work, "src");
  const migrations = join(src, "drizzle");
  let failedStep = "";
  let backupFile = "";
  let prodTouched = false;

  const step = async (name: string, fn: () => Promise<string | void>) => {
    const s = Date.now();
    log(`▶ ${name}`);
    try {
      const summary = await fn();
      if (INJECT === name) throw new Error(`injected failure after step "${name}" (HOURGLASS_DEPLOY_FAIL_AT)`);
      log(`✔ ${name} (${((Date.now() - s) / 1000).toFixed(1)}s)${summary ? `: ${summary}` : ""}`);
    } catch (err) {
      failedStep = name;
      throw err;
    }
  };

  try {
    await step("build", async () => {
      mkdirSync(src);
      const subdir = git("rev-parse", "--show-prefix").replace(/\/$/, "");
      await must("git", ["archive", "--format=tar", `--output=${join(work, "src.tar")}`, `${sha}:${subdir}`], { cwd: git("rev-parse", "--show-toplevel") });
      await must("tar", ["-xf", join(work, "src.tar"), "-C", src]);
      const built = await buildImage(sha, src, prefix);
      return built ? `built ${imageRef(sha)}` : `${imageRef(sha)} already exists, reused (idempotent)`;
    });

    await step("test", async () => {
      const { applied } = await runMigrations(envUrl("testing"), { migrationsFolder: migrations });
      await swapApp("app-test", sha, prefix);
      await waitHealthy(APP["app-test"].url, sha);
      await smokeTest(APP["app-test"].url, APP["app-test"].env, sha, prefix);
      return `testing migrated (+${applied}), app-test on ${imageRef(sha)}, smoke passed on :3100`;
    });

    await step("rehearsal", async () => {
      const name = rehearsalDbName(sha);
      const dump = join(work, "rehearsal.dump");
      await dumpProduction(dump);
      await createDatabase(name);
      try {
        await restoreIntoTesting(dump, name);
        const url = testingDbUrl(name);
        const before = await tableCounts(url);
        const { applied } = await runMigrations(url, { migrationsFolder: migrations });
        const again = await runMigrations(url, { migrationsFolder: migrations });
        if (again.applied !== 0) throw new Error(`migrations are not idempotent: a second run applied ${again.applied}`);
        const state = await migrationState(url, migrations);
        if (state.recorded < state.inJournal) throw new Error(`only ${state.recorded} of ${state.inJournal} migrations recorded`);
        const problems = dataLossProblems(before, await tableCounts(url));
        if (problems.length) throw new Error(`migration loses data: ${problems.join("; ")}`);
        const health = await bootCheck(sha, testingDbUrlInNetwork(name));
        if (health.db !== "ok" || health.version !== tagOf(sha)) throw new Error(`new image unhealthy on the copy: ${JSON.stringify(health)}`);
        const rows = Object.values(before).reduce((a, b) => a + b, 0);
        return `${name}: ${Object.keys(before).length} tables / ${rows} rows copied, +${applied} migrations, re-run no-op, no data lost, new image healthy on the copy; dropped`;
      } finally {
        await dropDatabase(name);
        rmSync(dump, { force: true });
      }
    });

    await step("backup", async () => {
      const dir = paths().backups;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      backupFile = join(dir, backupName(new Date(), sha));
      await dumpProduction(backupFile);
      const fd = openSync(backupFile, "r");
      const check = await run("docker", ["compose", "-f", COMPOSE_FILE, "exec", "-T", "db-prod", "pg_restore", "--list"], { stdinFd: fd }).finally(() =>
        closeSync(fd),
      );
      if (check.code !== 0) throw new Error(`backup ${backupFile} is not a readable archive`);
      const pruned = backupsToPrune(readdirSync(dir));
      for (const f of pruned) rmSync(join(dir, f));
      return `${backupFile} (${(statSync(backupFile).size / 1024).toFixed(1)} KiB, verified)${pruned.length ? `; pruned ${pruned.length} old` : ""}`;
    });

    await step("prod", async () => {
      prodTouched = true;
      const { applied } = await runMigrations(envUrl("production"), { migrationsFolder: migrations });
      await swapApp("app-prod", sha, prefix);
      await waitHealthy(APP["app-prod"].url, sha);
      await smokeTest(APP["app-prod"].url, APP["app-prod"].env, sha, prefix);
      return `production migrated (+${applied}), app-prod on ${imageRef(sha)}, smoke passed on :3200`;
    });
  } catch (err) {
    log(`✘ ${failedStep} failed: ${err instanceof Error ? err.message : String(err)}`);
    if (prodTouched) await recoverProduction(prevProd, backupFile, log, prefix);
    else log("production untouched: the failure came before the backup/prod steps");
    finish("failed");
    return 1;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  finish("ok");
  return 0;

  function finish(result: DeployRecord["result"]) {
    const durationS = Math.round((Date.now() - t0) / 1000);
    appendHistory({ time: new Date(t0).toISOString(), action: "deploy", sha, result, durationS, prevSha: prevProd, failedStep, note });
    log(`${result === "ok" ? "DEPLOYED" : "DEPLOY FAILED"} ${tagOf(sha)} in ${durationS}s (recorded in ${paths().deploys})`);
  }
}

/** After a failure in the prod step: put the previous image back. The database is never restored automatically. */
async function recoverProduction(prevProd: string, backupFile: string, log: (m: string) => void, prefix: string) {
  const now = shaOfImage(await runningImage("app-prod"));
  if (!prevProd) log("no previous production image to swap back to (first deploy); app-prod left as is");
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
    log(
      `  docker compose -f ${join(sharedProjectDir(), "infra", "docker-compose.yml")} exec -T db-prod sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < ${backupFile}`,
    );
  }
}

export async function rollback(): Promise<number> {
  const lock = lockOrRefuse("pipeline rollback");
  if (!lock) return EXIT_BUSY;
  try {
    return await rollbackLocked();
  } finally {
    lock.release();
  }
}

async function rollbackLocked(): Promise<number> {
  const current = shaOfImage(await runningImage("app-prod"));
  const target = rollbackTarget(readHistory(), current);
  const { t0, log, prefix } = makeLogger(`rollback ${current || "none"}`);
  if (!target) {
    console.error(`nothing to roll back to: no successful deploy older than the running ${current ? imageRef(current) : "(no app-prod)"} in ${paths().deploys}`);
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

export type { AppService };
