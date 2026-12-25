// CLK-106: what a standalone build was made from, so no script starts a build of other code. `pnpm build` writes the
// stamp; whatever starts the build asks needsBuild first. The stamp is the commit and one hash of every file that
// differs from it and isn't ignored: all of those can reach the build (Tailwind scans the whole folder for class
// names). .env files are left out by name, so no setting is ever read into it.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const STANDALONE = join(".next", "standalone");
/** Inside the output it describes, so anything that clears the build (`next build` does) clears the stamp. */
export const STAMP_FILE = join(STANDALONE, "build-stamp.json");
const SOURCES = [".", ":(exclude,glob)**/.env*"];

type Stamp = { commit: string; files: string };

const git = (root: string, args: string[]) =>
  execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 }).toString();

function content(path: string): string {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return "deleted";
  if (stat.isSymbolicLink()) return `link ${readlinkSync(path)}`;
  if (stat.isDirectory()) return "directory";
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** What a build of `root` would be made from now, or null where git can't say (the image build has no repository). */
function sourceStamp(root: string): Stamp | null {
  try {
    const commit = git(root, ["rev-parse", "HEAD"]).trim();
    const changed = git(root, ["diff", "--name-only", "--no-renames", "--relative", "-z", "HEAD", "--", ...SOURCES]);
    const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...SOURCES]);
    const files = createHash("sha256");
    for (const path of `${changed}${untracked}`.split("\0").filter(Boolean).sort()) files.update(`${path}\0${content(join(root, path))}\0`);
    return { commit, files: files.digest("hex") };
  } catch {
    return null;
  }
}

function whyStale(root: string): string | null {
  if (!existsSync(join(root, STANDALONE, "server.js"))) return "there is none";
  let built: Partial<Stamp>;
  try {
    built = JSON.parse(readFileSync(join(root, STAMP_FILE), "utf8")) as Partial<Stamp>;
  } catch {
    return "it has no stamp (it failed, or `pnpm build` didn't make it)";
  }
  const now = sourceStamp(root);
  if (!now) return "git can't say what is checked out";
  if (built.commit !== now.commit) return `it is of commit ${String(built.commit).slice(0, 8)}, not ${now.commit.slice(0, 8)}`;
  return built.files === now.files ? null : "files changed since it was built";
}

/** For whatever is about to start the standalone build: false when it may be reused, else true after one line saying why. */
export function needsBuild(root: string, log: (line: string) => void = console.log): boolean {
  const why = whyStale(root);
  if (why) log(`rebuilding the standalone build: ${why}`);
  return why !== null;
}

/**
 * Runs `build` (0 is success) and stamps its output with the sources as they were when it started, so an edit made
 * during the build counts as a change. A build that fails or throws leaves no stamp.
 */
export function stampedBuild(root: string, build: () => number): number {
  rmSync(join(root, STAMP_FILE), { force: true });
  const stamp = sourceStamp(root);
  const status = build();
  if (status === 0 && stamp) writeFileSync(join(root, STAMP_FILE), JSON.stringify(stamp));
  return status;
}
