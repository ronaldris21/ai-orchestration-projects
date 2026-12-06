// pnpm test:visual [--update-snapshots] — the visual baseline (tests/e2e/visual) through scripts/e2e.ts, refusing
// clearly on a platform the baseline wasn't rendered on.
import { spawnSync } from "node:child_process";
import { PROJECT_ROOT } from "./lib/env";
import { visualPlatformProblem } from "./lib/visual";

const problem = visualPlatformProblem(process.platform);
if (problem) {
  console.error(problem);
  process.exit(1);
}

const run = spawnSync("tsx", ["scripts/e2e.ts", "--config", "playwright.visual.config.ts", ...process.argv.slice(2)], {
  cwd: PROJECT_ROOT,
  stdio: "inherit",
});
process.exit(run.status ?? 1);
