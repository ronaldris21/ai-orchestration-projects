// Shared I/O for continuous deploy: git and command logs (from ../repo), the cd paths, health probes.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { PROJECT_ROOT } from "../env";
import { sharedProjectDir } from "../repo";

export { type Logged, childEnv, git, mainCheckout, projectPrefix, runLogged, sharedProjectDir } from "../repo";

export const gitOk = (args: string[], cwd = PROJECT_ROOT) => spawnSync("git", args, { cwd, stdio: "ignore" }).status === 0;

export const cdPaths = () => {
  const ai = join(sharedProjectDir(), ".ai-setup");
  return { runs: join(ai, "runs", "cd"), deploys: join(ai, "deploys.tsv") };
};

/** The last non-empty lines of a command's output, for a one-line failure note. */
export const lastLines = (text: string, n = 2) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-n)
    .join(" | ")
    .slice(0, 300);

/** The commit an app serves (`version` from /api/health), or null when it doesn't answer. */
export async function servedVersion(port: number): Promise<string | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) });
    const body = (await res.json()) as { version?: unknown };
    return typeof body.version === "string" && body.version ? body.version : null;
  } catch {
    return null;
  }
}
