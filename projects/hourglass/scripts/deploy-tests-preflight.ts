// CLK-246: the deploy tests skip themselves without Docker, which would read as green. Fail before vitest instead.
import { spawnSync } from "node:child_process";

if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0) {
  console.error("Docker is not running: the deploy tests would skip, so nothing would be proven");
  process.exit(1);
}
