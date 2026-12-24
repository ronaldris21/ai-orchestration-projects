import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { changedFiles, testChanged } from "./test-changed";

const root = mkdtempSync(join(tmpdir(), "test-changed-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A repo whose project is in a subfolder, with origin/dev at its first commit. No inherited GIT_* variable reaches git. */
function repo(name: string) {
  const top = join(root, name);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))), NODE_ENV: "test" as const, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args: string[]) => execFileSync("git", ["-C", top, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { env, stdio: "pipe" });
  const write = (path: string, body: string) => {
    mkdirSync(dirname(join(top, path)), { recursive: true });
    writeFileSync(join(top, path), body);
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
  };
  mkdirSync(top, { recursive: true });
  git("init", "-q", "-b", "work");
  write(".gitignore", "ignored.ts\n");
  for (const f of ["committed", "staged", "unstaged", "deleted", "untouched", "dev-only"]) write(`app/src/${f}.ts`, "1\n");
  write("other/outside.ts", "1\n");
  commit("base");
  git("update-ref", "refs/remotes/origin/dev", "HEAD");
  return { dir: join(top, "app"), git, write, commit, remove: (path: string) => rmSync(join(top, path)) };
}

describe("changedFiles", () => {
  it("lists committed, staged, unstaged and untracked files of the project, and nothing else", () => {
    const r = repo("all-kinds");
    r.write("app/src/committed.ts", "2\n");
    r.write("other/outside.ts", "2\n");
    r.commit("work");
    r.write("app/src/staged.ts", "2\n");
    r.git("add", "app/src/staged.ts");
    r.write("app/src/unstaged.ts", "2\n");
    r.write("app/src/(group)/[id]/new page.ts", "1\n");
    r.write("app/src/ignored.ts", "1\n");
    r.remove("app/src/deleted.ts");

    expect(changedFiles(r.dir).sort()).toEqual(["src/(group)/[id]/new page.ts", "src/committed.ts", "src/staged.ts", "src/unstaged.ts"]);
  });

  it("measures from the merge base, so what only origin/dev changed is not this branch's", () => {
    const r = repo("dev-moved");
    r.git("switch", "-q", "-c", "dev-tip");
    r.write("app/src/dev-only.ts", "2\n");
    r.commit("dev moves on");
    r.git("update-ref", "refs/remotes/origin/dev", "HEAD");
    r.git("switch", "-q", "work");

    expect(changedFiles(r.dir)).toEqual([]);
  });

  it("throws when origin/dev is missing instead of reporting nothing changed", () => {
    const r = repo("no-base");
    r.git("update-ref", "-d", "refs/remotes/origin/dev");
    expect(() => changedFiles(r.dir)).toThrow(/origin\/dev/);
  });
});

describe("testChanged", () => {
  it("exits 0 without starting vitest when nothing in the project changed", () => {
    const r = repo("clean");
    r.write("other/outside.ts", "2\n");
    const run = vi.fn(() => 1);

    expect(testChanged(r.dir, run, () => {})).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  it("runs the unit tests related to the changed files with 2 workers and returns vitest's exit code", () => {
    const r = repo("changed");
    r.write("app/src/unstaged.ts", "2\n");
    const run = vi.fn(() => 75);

    expect(testChanged(r.dir, run, () => {})).toBe(75);
    expect(run).toHaveBeenCalledExactlyOnceWith(["related", "--run", "--project", "unit", "--maxWorkers=2", "--passWithNoTests", "src/unstaged.ts"]);
  });
});
