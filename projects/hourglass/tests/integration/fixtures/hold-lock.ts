// Child process for lock.test.ts: takes the lock named in argv[2], prints "held", then waits to be killed.
import { acquireLock } from "../../../scripts/lib/lock";

await acquireLock(process.argv[2] ?? "missing-name");
console.log("held");
setInterval(() => {}, 1000);
