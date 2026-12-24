// Child process for deploy-phases.test.ts: the real deploy steps (runDeploy) under a per-run `deploy-test-*` lock (never the real `deploy` lock), against a
// throwaway STAND-IN that the test owns: the standalone container argv[5] (`app-ci-*`) on port argv[6], backed by the
// throwaway database argv[2] on the testing server. It never touches app-test, app-prod, db-test's main database or
// db-prod. Prints "READY" once the lock is held, or exits 75 if that private lock is somehow held (a leak).
// argv[3]: backups dir, argv[4]: file the run record is appended to, argv[7]: "production" (default: steps 1, 3–5 on
// the stand-in), "testing" (steps 1–2 on the stand-in) or "full" (all of them on the stand-in, for the cases that fail before
// the backup), argv[8]: the lock name, which must match ^deploy-test-. The regression step runs the single spec
// tests/e2e/health.spec.ts unless the case sets HOURGLASS_DEPLOY_REGRESSION_SPEC itself. HOURGLASS_STANDIN_TESTING_DB_QUERY
// is appended to the testing step's database URL (the test step's guard case; use ?port=1, never the production port).
// argv[7] "rollback": the steps of `pipeline rollback` on the stand-in, with HOURGLASS_STANDIN_TO as its --to, HOURGLASS_STANDIN_SAW as the commit
// the person saw running at the prompt, and argv[4] as the history.
// HOURGLASS_STANDIN_FIRST_DEPLOY=1 declares a first production deploy. HOURGLASS_STANDIN_SHA deploys that commit instead of
// HEAD; HOURGLASS_STANDIN_CONTRACTS_REF is the journal a rollback reads the stand-in database's contracts from (CLK-361).
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { databaseContracts } from "../../../scripts/lib/deploy/contract-floor";
import { testingDbUrl, testingDbUrlInNetwork } from "../../../scripts/lib/deploy/database";
import { type AppTarget, assertStandalone } from "../../../scripts/lib/deploy/docker";
import { formatRecord, parseRecords } from "../../../scripts/lib/deploy/history";
import { runDeploy, runRollback } from "../../../scripts/lib/deploy/pipeline";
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

if (!/^deploy-test-/.test(lockName)) throw new Error(`refusing lock name "${lockName}": stand-in deploys only take deploy-test-* locks`);

const sha = process.env.HOURGLASS_STANDIN_SHA || execFileSync("git", ["rev-parse", "HEAD"]).toString().trim();
let lock;
try {
  lock = await acquireLock(lockName, { checkBudgetMs: 120_000 });
} catch (err) {
  if (err instanceof LockBusyError) process.exit(75);
  throw err;
}
console.log(`READY pid=${process.pid}`);
const asTesting = mode === "testing";
const withTesting = asTesting || mode === "full";
process.env.HOURGLASS_DEPLOY_REGRESSION_SPEC ||= "tests/e2e/health.spec.ts";
const db = { url: testingDbUrl(dbName), container: "db-test" as const, dbName };
const record = (r: Parameters<typeof formatRecord>[0]) => appendFileSync(recordFile, `${formatRecord(r)}\n`);
const records = () => (existsSync(recordFile) ? parseRecords(readFileSync(recordFile, "utf8")) : []);
const deployStandIn = () => runDeploy(lock, {
  sha,
  branch: "stand-in",
  action: asTesting ? "test-deploy" : "deploy",
  banner: ` · STAND-IN ${asTesting ? "testing" : "production"}: ${name} on :${port} + ${dbName}`,
  note: "stand-in",
  testing: withTesting ? { app, dbUrl: `${db.url}${process.env.HOURGLASS_STANDIN_TESTING_DB_QUERY ?? ""}` } : null,
  production: asTesting ? null : {
    label: "stand-in production", app, db, backupsDir, restoreHint: false,
    firstDeploy: process.env.HOURGLASS_STANDIN_FIRST_DEPLOY === "1", lastServed: "",
    records, eligible: () => true,
  },
  record,
  settleMs: 0, // the private deploy-test-* lock has no earlier holder to wait for (guard.test.ts proves the wait itself)
});
const rollBackStandIn = () => runRollback(lock, {
  app, to: process.env.HOURGLASS_STANDIN_TO || undefined, records,
  eligible: () => true, record, settleMs: 0,
  contracts: () => databaseContracts(db.url, process.env.HOURGLASS_STANDIN_CONTRACTS_REF || "HEAD", records(), console.log),
  confirmed: process.env.HOURGLASS_STANDIN_SAW ? { current: process.env.HOURGLASS_STANDIN_SAW, tested: true } : undefined,
});
const code = await (mode === "rollback" ? rollBackStandIn() : deployStandIn());
await lock.release();
process.exit(code);
