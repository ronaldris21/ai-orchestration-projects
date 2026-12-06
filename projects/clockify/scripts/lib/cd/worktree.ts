// One dedicated worktree per environment, outside the repository, reset to exactly the commit being deployed.
// CD never builds or deploys from the main checkout or from an agent's worktree.
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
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

export type Checkout = { mode: "branch" } | { mode: "detached"; reason: string } | { mode: "refuse"; reason: string };

/**
 * How the worktree checks out a testing/production tip. CLK-2's deploy gate wants HEAD on the release branch itself
 * (`testing` / `main`) and that local branch at the tip. So the worktree takes the local branch when no other worktree
 * has it, creating it or fast-forwarding it to the tip. It never moves a branch that another worktree has checked out
 * (`main` in the main checkout) and never drops local commits that aren't on the tip. In those cases the checkout is
 * detached, and CLK-2's gate decides (today it refuses; see the PR's interface request).
 */
export function checkoutMode(c: { branch: string; heldElsewhere: string | null; localExists: boolean; localIsAncestor: boolean }): Checkout {
  if (c.heldElsewhere) return { mode: "detached", reason: `${c.branch} is checked out in ${c.heldElsewhere}` };
  if (c.localExists && !c.localIsAncestor) return { mode: "refuse", reason: `local branch ${c.branch} has commits that are not on origin/${c.branch}; refusing to reset it` };
  return { mode: "branch" };
}

/** The worktree (other than `self`) that has `branch` checked out, from `git worktree list --porcelain`. */
export function worktreeHolding(porcelain: string, branch: string, self: string): string | null {
  for (const block of porcelain.split("\n\n")) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    if (path && path !== self && new RegExp(`^branch refs/heads/${branch}$`, "m").test(block)) return path;
  }
  return null;
}

/**
 * Checks out `sha` in the environment's worktree (on the release branch for testing/production, see checkoutMode), removes every untracked and ignored file except
 * node_modules, copies the project's env files in from the main checkout, and installs dependencies from the lockfile.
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
  if (pair.env !== "development") {
    const mode = checkoutMode({
      branch: pair.branch,
      heldElsewhere: worktreeHolding(git(["worktree", "list", "--porcelain"]), pair.branch, wt),
      localExists: gitOk(["rev-parse", "--verify", "--quiet", `refs/heads/${pair.branch}`]),
      localIsAncestor: gitOk(["merge-base", "--is-ancestor", `refs/heads/${pair.branch}`, sha]),
    });
    if (mode.mode === "refuse") throw new Error(mode.reason);
    if (mode.mode === "branch") git(["checkout", "--quiet", "--force", "-B", pair.branch, sha], wt);
    else appendFileSync(logFile, `worktree stays detached: ${mode.reason}\n`);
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
