// One dedicated worktree per environment, outside the repository, reset to exactly the commit being deployed.
// CD never builds or deploys from the main checkout or from an agent's worktree.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, sep } from "node:path";
import { childEnv, git, gitOk, mainCheckout, projectPrefix, runLogged, sharedProjectDir } from "./exec";
import type { Pair } from "./plan";

/** `$HOURGLASS_CD_HOME`, else ~/.local/state/hourglass-cd/<repo>-<hash of its path>. */
export function cdHome(): string {
  if (process.env.HOURGLASS_CD_HOME) return process.env.HOURGLASS_CD_HOME;
  const repo = mainCheckout();
  const id = createHash("sha256").update(repo).digest("hex").slice(0, 8);
  return join(homedir(), ".local", "state", "hourglass-cd", `${basename(repo)}-${id}`);
}

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent + sep);

/**
 * Checks out `sha` (detached) in the environment's worktree, removes every untracked and ignored file except node_modules, copies the project's env files in from the main checkout, and installs dependencies from the lockfile.
 * Returns the project folder inside the worktree. Throws if the result isn't a clean checkout of `sha`.
 */
export async function prepareWorktree(pair: Pair, sha: string, logFile: string): Promise<string> {
  const wt = join(cdHome(), "worktrees", pair.env);
  mkdirSync(join(cdHome(), "worktrees"), { recursive: true });
  const main = realpathSync(mainCheckout());
  if (inside(wt, main) || inside(main, wt)) throw new Error(`refusing to use ${wt}: it overlaps the main checkout`);

  if (!existsSync(wt) || !gitOk(["rev-parse", "--is-inside-work-tree"], wt)) {
    rmSync(wt, { recursive: true, force: true });
    git(["worktree", "prune"]);
    git(["worktree", "add", "--detach", "--force", wt, sha]);
  } else {
    git(["checkout", "--quiet", "--detach", "--force", sha], wt);
    git(["clean", "-ffdxq", "-e", "node_modules"], wt);
  }
  const head = git(["rev-parse", "HEAD"], wt);
  if (head !== sha) throw new Error(`worktree ${wt} is at ${head}, not ${sha}`);
  if (git(["status", "--porcelain"], wt) !== "") throw new Error(`worktree ${wt} is not clean after reset`);

  const project = join(wt, projectPrefix());
  const shared = sharedProjectDir();
  for (const f of readdirSync(shared)) {
    if (/^\.env\.(development|testing|production|personas)$/.test(f)) copyFileSync(join(shared, f), join(project, f));
  }
  const install = await runLogged("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], logFile, { cwd: project, env: childEnv() });
  if (install.code !== 0) throw new Error(`pnpm install failed in ${project}`);
  return project;
}
