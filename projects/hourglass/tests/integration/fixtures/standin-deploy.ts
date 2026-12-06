// Child process for deploy-phases.test.ts: the real deploy steps (runDeploy) under a per-run `deploy-test-*` lock (never the real `deploy` lock), against a
// throwaway STAND-IN that the test owns: the standalone container argv[5] (`app-ci-*`) on port argv[6], backed by the
// throwaway database argv[2] on the testing server. It never touches app-test, app-prod, db-test's main database or
// db-prod. Prints "READY" once the lock is held, or exits 75 if that private lock is somehow held (a leak).
// argv[3]: backups dir, argv[4]: file the run record is appended to, argv[7]: "production" (default: steps 1, 3–5 on
// the stand-in) or "testing" (steps 1–2 on the stand-in), argv[8]: the lock name, which must match ^deploy-test-.
// HOURGLASS_STANDIN_DB_RECONCILE (JSON DbReconcile, test-only): the `db` step against a throwaway `hgci-*` db-prod stand-in
// (helpers/db-standin.ts); absent, the step is skipped as for every other stand-in.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { testingDbUrl, testingDbUrlInNetwork } from "../../../scripts/lib/deploy/database";
import type { DbDriftTarget, DbReconcile } from "../../../scripts/lib/deploy/db-container";
import { type AppTarget, assertStandalone } from "../../../scripts/lib/deploy/docker";
import { formatRecord } from "../../../scripts/lib/deploy/history";
import { runDeploy } from "../../../scripts/lib/deploy/pipeline";
import { LockBusyError, acquireLock } from "../../../scripts/lib/lock";

const [dbName = "", backupsDir = "", recordFile = "", name = "", port = "", mode = "production", lockName = ""] = process.argv.slice(2);
const app: AppTarget = {
  kind: "standalone",
  name,
  port: Number(port),
  url: `http://127.0.0.1:${port}`,
  env: "ci-standin",
  databaseUrlInNetwork: testingDbUrlInNetwork(dbName),
  authSecret: process.env.HOURGLASS_CI_AUTH_SECRET ?? "",
};
assertStandalone(app); // fails fast on app-test / app-prod or a port outside 3300–3399
if (!/^ci_\d{13}_[0-9a-f]{6}$/.test(dbName)) throw new Error(`refusing stand-in database ${dbName}: only ci_* throwaway databases`);

const reconcileDb = process.env.HOURGLASS_STANDIN_DB_RECONCILE ? (JSON.parse(process.env.HOURGLASS_STANDIN_DB_RECONCILE) as DbReconcile) : null;
if (reconcileDb && (!/^hgci-/.test(reconcileDb.expect.project) || reconcileDb.composeArgs[0] !== "-p" || reconcileDb.composeArgs[1] !== reconcileDb.expect.project))
  throw new Error(`refusing db stand-in ${reconcileDb.expect.project}: only throwaway hgci-* compose projects, named with -p`);

const dbDrift = process.env.HOURGLASS_STANDIN_DB_DRIFT ? (JSON.parse(process.env.HOURGLASS_STANDIN_DB_DRIFT) as DbDriftTarget) : null;
if (dbDrift && (!/^hgci-/.test(dbDrift.expect.project) || dbDrift.composeArgs[0] !== "-p" || dbDrift.composeArgs[1] !== dbDrift.expect.project))
  throw new Error(`refusing db stand-in ${dbDrift.expect.project}: only throwaway hgci-* compose projects, named with -p`);

if (!/^deploy-test-/.test(lockName)) throw new Error(`refusing lock name "${lockName}": stand-in deploys only take deploy-test-* locks`);

const sha = execFileSync("git", ["rev-parse", "HEAD"]).toString().trim();
let lock;
try {
  lock = await acquireLock(lockName, { checkTimeoutMs: 120_000 });
} catch (err) {
  if (err instanceof LockBusyError) process.exit(75);
  throw err;
}
console.log(`READY pid=${process.pid}`);
const asTesting = mode === "testing";
const db = { url: testingDbUrl(dbName), container: "db-test" as const, dbName };
const code = await runDeploy(lock, {
  sha,
  branch: "stand-in",
  action: asTesting ? "test-deploy" : "deploy",
  banner: ` · STAND-IN ${asTesting ? "testing" : "production"}: ${name} on :${port} + ${dbName}`,
  note: "stand-in",
  testing: asTesting ? { app, dbUrl: db.url } : null,
  production: asTesting ? null : { label: "stand-in production", app, db, backupsDir, restoreHint: false, reconcileDb, dbDrift },
  record: (r) => appendFileSync(recordFile, `${formatRecord(r)}\n`),
});
await lock.release();
process.exit(code);
