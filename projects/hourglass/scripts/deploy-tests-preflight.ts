// CLK-246: the deploy tests skip themselves when something they need is missing, which would read as green. Fail
// before vitest instead. Each check mirrors a `skipIf` in the integration-deploy files.
import { spawnSync } from "node:child_process";
import { localPreviousImage } from "../tests/integration/helpers/previous-image";

const docker = (...args: string[]) => spawnSync("docker", args, { stdio: "ignore" }).status === 0;

function missing(): string | null {
  if (!docker("info")) return "Docker is not running";
  if (!docker("image", "inspect", "node:24-alpine")) return "the node:24-alpine image is missing (docker pull node:24-alpine)";
  if (!localPreviousImage().prev) return "no hourglass:<sha12> image of an earlier commit of HEAD exists (docker build one)";
  return null;
}

const why = missing();
if (why) {
  console.error(`${why}: the deploy tests would skip, so nothing would be proven`);
  process.exit(1);
}
