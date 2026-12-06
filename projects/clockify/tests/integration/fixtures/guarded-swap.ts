// Child process for deploy-stop.test.ts. Under the real `deploy` lock and guardRun (the code the deploy's prod step
// uses), it swaps app-test, standing in for app-prod, to the image in argv[2], with swap-back to the image app-test
// ran before. argv[3] = "pause" first waits in a killable child before the swap (to lose the lock before the swap).
// Prints "READY pid=<pid>" once the lock is held; the test then signals it or kills its lock connection.
import { acquireLock } from "../../../scripts/lib/lock";
import { APP, runningImage, shaOfImage, swapApp, waitHealthy } from "../../../scripts/lib/deploy/docker";
import { must } from "../../../scripts/lib/deploy/exec";
import { guardRun, swapBack } from "../../../scripts/lib/deploy/guard";

const target = process.argv[2] ?? "";
const pause = process.argv[3] === "pause";
const log = (m: string) => console.log(`[guarded-swap] ${m}`);
const lock = await acquireLock("deploy");
const guard = guardRun(lock, log, () => log("RECORDED interrupted"));
const prev = shaOfImage(await runningImage("app-test"));
console.log(`READY pid=${process.pid} prev=${prev}`);
try {
  if (pause) await must("sleep", ["30"]);
  guard.onStop(() => swapBack("app-test", prev, log, "  ").then(() => {}));
  await lock.assertHeld();
  log("SWAPPING");
  await swapApp("app-test", target, "  ");
  await waitHealthy(APP["app-test"].url, target);
  log("SWAPPED");
  guard.end();
  await lock.release();
  process.exit(0);
} catch (err) {
  log(`STOPPED (${guard.stopReason() || "failure"}): ${err instanceof Error ? err.message : String(err)}`);
  await guard.recover();
  guard.end();
  await lock.release();
  process.exit(1);
}
