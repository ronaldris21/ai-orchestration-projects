// Child process for cleanup.test.ts: runs a detached "stage" that blocks in spawnSync on a sleeping grandchild (the
// shape of scripts/e2e.ts running Playwright), under killGroupOnCleanup. Prints the grandchild's pid, then waits.
import { spawn } from "node:child_process";
import { isShuttingDown, killGroupOnCleanup, registerCleanup } from "../../../scripts/lib/cleanup";

const grandchild = `console.log("grandchild " + process.pid); setInterval(() => {}, 1000);`;
const stage = `require("node:child_process").spawnSync(process.execPath, ["-e", ${JSON.stringify(grandchild)}], { stdio: "inherit" });`;
const child = spawn(process.execPath, ["-e", stage], { detached: true, stdio: ["ignore", "pipe", "inherit"] });
registerCleanup(() => console.log(`shutting-down:${isShuttingDown()}`));
killGroupOnCleanup(child, Number(process.argv[2] ?? 30_000));
child.stdout.on("data", (chunk: Buffer) => process.stdout.write(chunk));
setInterval(() => {}, 1000);
