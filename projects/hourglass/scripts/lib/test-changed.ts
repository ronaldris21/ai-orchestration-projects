// The unit tests related to what this checkout changed against origin/dev (CLK-243): the stop gate's short check.
// `vitest related` follows imports only, so a test that reads a changed file from disk waits for `pnpm pipeline ci`.
import { execFileSync, spawnSync } from "node:child_process";

const BASE = "origin/dev";

/**
 * Files under `dir`, relative to it, that differ from its merge base with origin/dev: committed, staged, unstaged and
 * untracked. Deleted files are left out, since vitest cannot follow imports of a file that is gone.
 */
export function changedFiles(dir: string): string[] {
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  const from = git("merge-base", BASE, "HEAD").trim();
  const tracked = git("diff", "--name-only", "--relative", "--diff-filter=d", "-z", from);
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z");
  return [...new Set(`${tracked}${untracked}`.split("\0").filter(Boolean))];
}

function vitest(dir: string, args: string[]): number {
  const run = spawnSync("vitest", args, { cwd: dir, stdio: "inherit" });
  if (run.error) console.error(`test:changed: could not start vitest: ${run.error.message}`);
  return run.status ?? 1;
}

/** Runs those tests with 2 workers and returns vitest's exit code; 0 without starting it when nothing changed. */
export function testChanged(
  dir: string,
  run: (args: string[]) => number = (args) => vitest(dir, args),
  log: (message: string) => void = console.log,
): number {
  const files = changedFiles(dir);
  if (files.length === 0) {
    log(`test:changed: nothing changed against ${BASE}`);
    return 0;
  }
  return run(["related", "--run", "--project", "unit", "--maxWorkers=2", "--passWithNoTests", ...files]);
}
