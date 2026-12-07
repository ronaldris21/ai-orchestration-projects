// Child process for lock-stall.test.ts: takes the lock named in argv[2] through LOCK_URL (a stall proxy) with
// LOCK_HEARTBEAT_MS, prints "held", then waits to be killed.
import { acquireLock } from "../../../scripts/lib/lock";

await acquireLock(process.argv[2] ?? "missing-name", { url: process.env.LOCK_URL, heartbeatMs: Number(process.env.LOCK_HEARTBEAT_MS) });
console.log("held");
setInterval(() => {}, 1000);
