// CLK-403: `--last-failed` reruns a list only when this folder made it from the commit and the arguments of now, on a
// clean tree. The Playwright here is a fake that treats its list as Playwright 1.65 does; the repository is a throwaway.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lastFailedRefusal, runKeepingList } from "./last-failed";
import { PROJECT_ROOT } from "./env";

const LIST = join("test-results", ".last-run.json");

let root: string;
/** The tests of the throwaway project, as "file:title", and whether each passes. */
let suite: Record<string, boolean>;

const write = (path: string, text: string) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, stdio: "pipe" })
    .toString()
    .trim();
const commit = (message: string) => {
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", message);
};

/**
 * Playwright 1.65 with its list: `--last-failed` keeps the listed tests, and every test when there is no readable list;
 * a run that runs no test fails; each run but `--list` writes its own list over the old one.
 */
function fakePlaywright(args: string[], env: Record<string, string>): { ran: string[]; status: number } {
  const list = env.PLAYWRIGHT_LAST_RUN_OUTPUT_FILE ?? join(root, LIST);
  const files = args.filter((a) => a.endsWith(".spec.ts"));
  let ran = Object.keys(suite).filter((id) => files.length === 0 || files.includes(id.split(":")[0]!));
  if (args.includes("--last-failed") && existsSync(list)) {
    const failed = (JSON.parse(readFileSync(list, "utf8")) as { failedTests: string[] }).failedTests;
    ran = ran.filter((id) => failed.includes(id));
  }
  if (args.includes("--list")) return { ran: [], status: 0 };
  const failedTests = ran.filter((id) => !suite[id]);
  const status = ran.length > 0 && failedTests.length === 0 ? 0 : 1;
  mkdirSync(join(list, ".."), { recursive: true });
  writeFileSync(list, JSON.stringify({ status: status === 0 ? "passed" : "failed", failedTests }));
  return { ran, status };
}

/** One `pnpm test:e2e <args>`, in the order scripts/e2e.ts does it. */
function testE2e(...args: string[]): { refused: string | null; ran: string[]; status: number } {
  const refused = lastFailedRefusal(root, args);
  if (refused) return { refused, ran: [], status: 2 };
  let ran: string[] = [];
  const status = runKeepingList(root, args, (env) => {
    const run = fakePlaywright(args, env);
    ran = run.ran;
    return run.status;
  });
  return { refused: null, ran, status };
}

/** `--last-failed` ran nothing, exited non-zero and said this. */
function expectRefused(result: ReturnType<typeof testE2e>, ...said: (string | RegExp)[]) {
  expect(result.ran).toEqual([]);
  expect(result.status).not.toBe(0);
  for (const part of said) expect(result.refused).toMatch(part);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "last-failed-"));
  suite = { "a.spec.ts:one": true, "a.spec.ts:two": false, "b.spec.ts:three": false };
  git("init", "-q");
  write(".gitignore", "test-results/\n");
  write("a.spec.ts", "one");
  write("b.spec.ts", "three");
  commit("one");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("--last-failed", () => {
  it("refuses a list another run left in the slot, which would turn a red spec green", () => {
    write(LIST, JSON.stringify({ status: "failed", failedTests: ["a.spec.ts:one"] }));
    expectRefused(testE2e("a.spec.ts", "--last-failed"), /--last-failed refused/, /pnpm test:e2e a\.spec\.ts/);
  });

  it("refuses when there is no list, where Playwright would run everything", () => {
    expectRefused(testE2e("--last-failed"), /there is no list/, "Run `pnpm test:e2e`");
  });

  it("refuses a list it cannot read", () => {
    write(LIST, "not json");
    expectRefused(testE2e("--last-failed"), /there is no list/);
  });

  it("reruns only the failed tests of the same commit and arguments, again after that rerun", () => {
    expect(testE2e("a.spec.ts", "b.spec.ts").status).toBe(1);
    expect(testE2e("a.spec.ts", "b.spec.ts", "--last-failed")).toEqual({ refused: null, ran: ["a.spec.ts:two", "b.spec.ts:three"], status: 1 });
    suite["a.spec.ts:two"] = true;
    expect(testE2e("a.spec.ts", "--last-failed", "b.spec.ts").ran).toEqual(["a.spec.ts:two", "b.spec.ts:three"]);
    expect(testE2e("a.spec.ts", "b.spec.ts", "--last-failed").ran).toEqual(["b.spec.ts:three"]);
  });

  it("refuses a list of another commit", () => {
    testE2e();
    const old = git("rev-parse", "--short=8", "HEAD");
    commit("two");
    expectRefused(testE2e("--last-failed"), `of commit ${old}, not ${git("rev-parse", "--short=8", "HEAD")}`, "Run `pnpm test:e2e`");
  });

  it.each([
    ["an edited file", () => write("a.spec.ts", "edited")],
    ["an untracked file", () => write("new.ts", "new")],
    ["an untracked file that personal git settings hide", () => (git("config", "status.showUntrackedFiles", "no"), write("new.ts", "new"))],
    ["a renamed spec file", () => renameSync(join(root, "a.spec.ts"), join(root, "c.spec.ts"))],
  ])("refuses with uncommitted changes: %s", (_, change) => {
    testE2e();
    change();
    expectRefused(testE2e("--last-failed"), /uncommitted changes/, "`pnpm test:e2e`");
  });

  it("refuses a list that was made with uncommitted changes, after they are gone", () => {
    write("a.spec.ts", "edited");
    testE2e();
    write("a.spec.ts", "one");
    expectRefused(testE2e("--last-failed"), /was made with uncommitted changes/);
  });

  it("refuses a list from a run during which the commit changed", () => {
    runKeepingList(root, [], (env) => {
      const { status } = fakePlaywright([], env);
      commit("during");
      return status;
    });
    expectRefused(testE2e("--last-failed"), /does not say which commit/, /the commit changed during it/);
  });

  it("leaves the record alone when a rerun writes no list, such as one the load gate stops", () => {
    testE2e();
    // The commit moved between the question and the run (the build takes that long).
    commit("two");
    expect(runKeepingList(root, ["--last-failed"], () => 75)).toBe(75);
    expectRefused(testE2e("--last-failed"), /of commit [0-9a-f]{8}, not [0-9a-f]{8}/);
  });

  it("refuses a list whose spec files were renamed and committed", () => {
    testE2e();
    renameSync(join(root, "a.spec.ts"), join(root, "c.spec.ts"));
    commit("renamed");
    suite = { "c.spec.ts:one": true, "c.spec.ts:two": false, "b.spec.ts:three": true };
    expectRefused(testE2e("--last-failed"), /of commit [0-9a-f]{8}, not [0-9a-f]{8}/);
  });

  it.each([
    ["other files", ["a.spec.ts"], ["b.spec.ts"], "pnpm test:e2e a.spec.ts", "pnpm test:e2e b.spec.ts"],
    ["all of them after some", ["a.spec.ts"], [], "pnpm test:e2e a.spec.ts", "pnpm test:e2e"],
    ["some after all of them", [], ["a.spec.ts"], "pnpm test:e2e", "pnpm test:e2e a.spec.ts"],
    ["another config", [], ["--config", "playwright.visual.config.ts"], "pnpm test:e2e", "pnpm test:visual"],
    ["a filter", [], ["--grep", "a title"], "pnpm test:e2e", "pnpm test:e2e --grep 'a title'"],
  ])("refuses a list of another selection: %s", (_, first, then, made, asked) => {
    testE2e(...first);
    const result = testE2e(...then, "--last-failed");
    expectRefused(result);
    expect(result.refused).toContain(`the list is of \`${made}\`, not of \`${asked}\``);
    expect(result.refused).toContain(`or run \`${asked}\` without --last-failed.`);
  });

  it("names both commands, with the visual suite by its own name and arguments quoted", () => {
    testE2e("--config", "playwright.visual.config.ts");
    expectRefused(testE2e("--grep", "a title", "--last-failed"), "`pnpm test:visual --last-failed`", "`pnpm test:e2e --grep 'a title'`");
  });

  it("refuses the empty list of a green run", () => {
    suite = { "a.spec.ts:one": true };
    expect(testE2e().status).toBe(0);
    expectRefused(testE2e("--last-failed"), /passed, so there is nothing to rerun/, "`pnpm test:e2e`");
  });

  it("refuses the empty list of a run that failed outside the tests", () => {
    suite = {};
    expect(testE2e().status).toBe(1);
    expectRefused(testE2e("--last-failed"), /without naming a test/, "`pnpm test:e2e`");
  });

  it("forgets the old list when a run writes none", () => {
    testE2e();
    testE2e("--list");
    expectRefused(testE2e("--last-failed"), /there is no list/);
  });

  it("refuses --last-failed-file, which would read a list from anywhere", () => {
    testE2e();
    expectRefused(testE2e("--last-failed", "--last-failed-file", "x.json"), /--last-failed-file/);
    expectRefused(testE2e("--last-failed", "--last-failed-file=x.json"), /--last-failed-file/);
  });

  it("keeps the list in this folder, whatever the shell says", () => {
    let env: Record<string, string> = {};
    runKeepingList(root, [], (given) => ((env = given), 0));
    expect(env).toEqual({ PLAYWRIGHT_LAST_RUN_OUTPUT_FILE: join(root, LIST) });
  });

  it("leaves a run without --last-failed as it was, on any tree", () => {
    write("a.spec.ts", "edited");
    expect(testE2e()).toEqual({ refused: null, ran: Object.keys(suite), status: 1 });
  });
});

describe("scripts/e2e.ts", () => {
  it("asks before it builds, and runs Playwright only through the list's keeper", () => {
    const text = readFileSync(join(PROJECT_ROOT, "scripts/e2e.ts"), "utf8");
    expect(text).toMatch(/lastFailedRefusal\([\s\S]*needsBuild\([\s\S]*runKeepingList\([\s\S]*spawnSync\("playwright"/);
    expect(text.match(/spawnSync\("playwright"/g)).toHaveLength(1);
  });
});
