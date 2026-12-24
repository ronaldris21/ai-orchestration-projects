// Where this project lived at an older commit. Folders get renamed (CLK-53: projects/clockify → projects/hourglass),
// so a commit production still runs may hold the project somewhere else. The project is the folder whose
// package.json has this project's name.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const git = (top: string, args: string[]) => spawnSync("git", args, { cwd: top, encoding: "utf8" });

/** The project's folder (relative to the repo top, "" for the root) at `sha`. Throws when no folder matches. */
export function projectDirAt(top: string, sha: string, currentDir: string, name: string): string {
  const nameAt = (dir: string) => {
    const r = git(top, ["show", `${sha}:${dir ? `${dir}/` : ""}package.json`]);
    if (r.status !== 0) return undefined;
    try {
      return (JSON.parse(r.stdout) as { name?: string }).name;
    } catch {
      return undefined;
    }
  };
  if (nameAt(currentDir) === name) return currentDir;
  const ls = git(top, ["ls-tree", "-r", "--name-only", sha]);
  if (ls.status !== 0) throw new Error(`git ls-tree ${sha} failed: ${ls.stderr.trim()}`);
  const dirs = ls.stdout
    .split("\n")
    .filter((p) => (p === "package.json" || p.endsWith("/package.json")) && !p.includes("node_modules/"))
    .map((p) => (p === "package.json" ? "" : dirname(p)))
    .filter((d) => nameAt(d) === name);
  if (dirs.length !== 1) throw new Error(`${sha}: ${dirs.length ? `several folders hold package "${name}": ${dirs.join(", ")}` : `no folder holds package "${name}"`}`);
  return dirs[0]!;
}

/** The repo's top and the folder (relative to it) that held the project at `root` as of `sha`. */
export function projectAtRef(root: string, sha: string): { top: string; dir: string } {
  const { name } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name: string };
  const at = (flag: string) => {
    const r = git(root, ["rev-parse", flag]);
    if (r.status !== 0) throw new Error(`git rev-parse ${flag} failed: ${r.stderr?.trim() ?? r.error?.message}`);
    return r.stdout.trim();
  };
  const top = at("--show-toplevel");
  return { top, dir: projectDirAt(top, sha, at("--show-prefix").replace(/\/$/, ""), name) };
}
