// CLK-106: a standalone build is reused only when it is a build of what is checked out. The builds here are fakes that
// write server.js into a throwaway repository.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STAMP_FILE, needsBuild, stampedBuild } from "./build-stamp";
import { readSources } from "./e2e-callers";
import { PROJECT_ROOT } from "./env";

let root: string;
const dirs: string[] = [];

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "build-stamp-"));
  dirs.push(dir);
  return dir;
}
const write = (path: string, text: string, at = root) => {
  mkdirSync(join(at, path, ".."), { recursive: true });
  writeFileSync(join(at, path), text);
};
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, stdio: "pipe" });
const commit = (message: string) => {
  git("add", "-A");
  git("commit", "-q", "-m", message);
};
const fakeBuild = (status = 0, at = root) => () => {
  write(".next/standalone/server.js", "built", at);
  return status;
};
/** What the next start of the standalone build would do: the lines it prints before rebuilding, none when it reuses. */
function reasons(at = root): string[] {
  const lines: string[] = [];
  expect(needsBuild(at, (line) => lines.push(line))).toBe(lines.length > 0);
  return lines;
}

beforeEach(() => {
  root = tempDir();
  git("init", "-q");
  write(".gitignore", ".next/\nignored/\n.env*\n");
  write("src/page.tsx", "one");
  commit("one");
});
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the standalone build's stamp", () => {
  it("says to build when there is no build", () => {
    expect(reasons()).toEqual([expect.stringMatching(/^rebuilding the standalone build: there is none$/)]);
  });

  it("reuses a build of what is checked out", () => {
    expect(stampedBuild(root, fakeBuild())).toBe(0);
    expect(reasons()).toEqual([]);
  });

  it("passes on the exit status of a failed build, which is what `pnpm build` exits with", () => {
    expect(stampedBuild(root, fakeBuild(7))).toBe(7);
  });

  it("reuses a build made with uncommitted and untracked files that have not changed since", () => {
    write("src/page.tsx", "two");
    write("src/new.tsx", "new");
    stampedBuild(root, fakeBuild());
    expect(reasons()).toEqual([]);
  });

  it("rebuilds a build of another commit", () => {
    stampedBuild(root, fakeBuild());
    write("src/page.tsx", "two");
    commit("two");
    expect(reasons()).toEqual([expect.stringMatching(/it is of commit [0-9a-f]{8}, not [0-9a-f]{8}$/)]);
  });

  it.each([
    ["an edited file", () => write("src/page.tsx", "two")],
    ["a new untracked file", () => write("src/new.tsx", "new")],
    ["a deleted file", () => unlinkSync(join(root, "src/page.tsx"))],
  ])("rebuilds after %s", (_, change) => {
    stampedBuild(root, fakeBuild());
    change();
    expect(reasons()).toEqual([expect.stringMatching(/files changed since it was built$/)]);
  });

  it("rebuilds after a second edit of a file that was already edited", () => {
    write("src/page.tsx", "two");
    stampedBuild(root, fakeBuild());
    write("src/page.tsx", "three");
    expect(reasons()).toHaveLength(1);
  });

  it("rebuilds after a file changed while it was being built", () => {
    stampedBuild(root, () => {
      write("src/page.tsx", "two");
      return fakeBuild()();
    });
    expect(reasons()).toHaveLength(1);
  });

  it.each([
    ["returns a failure", fakeBuild.bind(null, 1)],
    [
      "throws halfway",
      () => () => {
        fakeBuild()();
        throw new Error("copy failed");
      },
    ],
  ])("leaves no stamp when the build %s, not even the previous one", (_, failing) => {
    stampedBuild(root, fakeBuild());
    try {
      stampedBuild(root, failing());
    } catch {
      // the caller sees the error; only the stamp matters here
    }
    expect(reasons()).toEqual([expect.stringMatching(/it has no stamp/)]);
  });

  it("ignores files git ignores and never reads a .env file, ignored or not", () => {
    write(".gitignore", ".next/\nignored/\n");
    write(".env.example", "A=");
    commit("settings not ignored");
    stampedBuild(root, fakeBuild());
    write("ignored/cache", "x");
    write(".env.local", "A=1");
    write("sub/.env", "A=1");
    write(".env.example", "B=");
    expect(reasons()).toEqual([]);
  });

  it("holds the commit and one hash", () => {
    write(".env.local", "A=canary-value");
    stampedBuild(root, fakeBuild());
    expect(JSON.parse(readFileSync(join(root, STAMP_FILE), "utf8"))).toEqual({
      commit: expect.stringMatching(/^[0-9a-f]{40}$/),
      files: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  // Hourglass is such a folder, and there git names files from the repository's root unless asked otherwise.
  it("follows the files of a project that is a folder of a larger repository", () => {
    const at = join(root, "projects/app");
    write("projects/app/src/page.tsx", "one");
    commit("app");
    write("projects/app/src/page.tsx", "two");
    stampedBuild(at, fakeBuild(0, at));
    write("src/page.tsx", "edited outside the project");
    expect(reasons(at)).toEqual([]);
    write("projects/app/src/page.tsx", "three");
    expect(reasons(at)).toHaveLength(1);
  });

  it("is left out, without failing the build, where there is no repository (the image build)", () => {
    const bare = tempDir();
    expect(stampedBuild(bare, fakeBuild(0, bare))).toBe(0);
    expect(reasons(bare)).toHaveLength(1);
  });
});

describe("the scripts that start the standalone build", () => {
  it("each ask needsBuild first", () => {
    const starters = readSources(PROJECT_ROOT, ["scripts"]).filter(({ file, text }) => file !== "scripts/lib/server.ts" && /\bstartStandalone\(/.test(text));
    expect(starters.map(({ file }) => file)).toEqual(expect.arrayContaining(["scripts/e2e.ts", "scripts/lib/preview.ts"]));
    expect(starters.filter(({ text }) => !/\bneedsBuild\(/.test(text)).map(({ file }) => file)).toEqual([]);
  });
});
