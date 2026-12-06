// Child process for deploy-phases.test.ts: the real deploy steps (runDeploy) under the real `deploy` lock, with a
// STAND-IN production that lives on the testing environment only: app-test is the app, the throwaway database in
// argv[2] (on the testing server) is the database. Production is never touched. Prints "READY" once the lock is held,
// or exits 75 if a real deploy holds it. argv[3]: backups dir, argv[4]: file the run record is appended to.
import { appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { testingDbUrl } from "../../../scripts/lib/deploy/database";
import { formatRecord } from "../../../scripts/lib/deploy/history";
import { runDeploy } from "../../../scripts/lib/deploy/pipeline";
import { LockBusyError, acquireLock } from "../../../scripts/lib/lock";

const [dbName = "", backupsDir = "", recordFile = ""] = process.argv.slice(2);
const sha = execFileSync("git", ["rev-parse", "HEAD"]).toString().trim();
let lock;
try {
  lock = await acquireLock("deploy");
} catch (err) {
  if (err instanceof LockBusyError) process.exit(75);
  throw err;
}
console.log(`READY pid=${process.pid}`);
const code = await runDeploy(lock, {
  sha,
  branch: "stand-in",
  action: "deploy",
  banner: ` · STAND-IN production: app-test + ${dbName} on the testing server`,
  note: "stand-in",
  testing: null,
  production: {
    label: "stand-in production",
    service: "app-test",
    db: { url: testingDbUrl(dbName), container: "db-test", dbName },
    backupsDir,
    restoreHint: false,
  },
  record: (r) => appendFileSync(recordFile, `${formatRecord(r)}\n`),
});
await lock.release();
process.exit(code);
