// CLK-403: `--last-failed` may use only a list that this folder made from the commit and the arguments of now, on a
// clean tree. Playwright alone reruns everything when it finds no list, and can't tell what made the one it finds.
// What a list was made from is written into the list itself, so whatever writes a new list drops it.
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FLAG = "--last-failed";
const VISUAL = ["--config", "playwright.visual.config.ts"];

/** `commit` is null where the run did not keep one; `clean` covers its start and its end. */
type MadeFrom = { commit: string | null; clean: boolean; args: string[] };
type List = { status?: string; failedTests: string[]; madeFrom?: MadeFrom };

const listFile = (root: string) => join(root, "test-results", ".last-run.json");

/** HEAD and whether the tree is clean, judged as `pnpm pipeline ci` does; null and dirty where git can't say. */
function checkout(root: string): { commit: string | null; clean: boolean } {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  try {
    return { commit: git("rev-parse", "HEAD"), clean: git("status", "--porcelain") === "" && git("ls-files", "--others", "--exclude-per-directory=.gitignore") === "" };
  } catch {
    return { commit: null, clean: false };
  }
}

function readList(root: string): List | null {
  try {
    const list = JSON.parse(readFileSync(listFile(root), "utf8")) as Partial<List>;
    return Array.isArray(list.failedTests) ? (list as List) : null;
  } catch {
    return null;
  }
}

const quote = (arg: string) => (/^[\w./:=@,-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`);

/** The command to type for these arguments. */
function command(args: string[]): string {
  const visual = VISUAL.every((arg, i) => args[i] === arg);
  return ["pnpm", visual ? "test:visual" : "test:e2e", ...args.slice(visual ? VISUAL.length : 0).map(quote)].join(" ");
}

const selection = (args: string[]) => args.filter((arg) => arg !== FLAG);

/** Why the list can't be trusted for `args`, and what to run instead; null when it can. */
function problem(root: string, args: string[]): string | null {
  const instead = `Run \`${command(args)}\` without ${FLAG}.`;
  if (args.some((arg) => arg.split("=")[0] === `${FLAG}-file`)) return `the list is always the one in this folder's test-results, so ${FLAG}-file is not taken. ${instead}`;
  const now = checkout(root);
  if (!now.clean) return `there are uncommitted changes, so no list is of this code. ${instead}`;
  const list = readList(root);
  if (!list) return `there is no list of an earlier run in this folder. ${instead}`;
  const from = list.madeFrom;
  if (!from?.commit) return `the list does not say which commit it is of (that run was cut off, the commit changed during it, or another tool made the list). ${instead}`;
  if (from.commit !== now.commit) return `the list is of commit ${from.commit.slice(0, 8)}, not ${now.commit?.slice(0, 8)}. ${instead}`;
  if (!from.clean) return `the list was made with uncommitted changes. ${instead}`;
  if (JSON.stringify(from.args) !== JSON.stringify(args)) {
    return `the list is of \`${command(from.args)}\`, not of \`${command(args)}\`. Rerun its failures with \`${command([...from.args, FLAG])}\`, or run \`${command(args)}\` without ${FLAG}.`;
  }
  if (list.failedTests.length > 0) return null;
  if (list.status === "passed") return `the run that made the list passed, so there is nothing to rerun. ${instead}`;
  return `the run that made the list failed without naming a test (it stopped outside the tests). ${instead}`;
}

/** Call before anything starts: the sentence that refuses `--last-failed`, or null to go on. */
export function lastFailedRefusal(root: string, args: string[]): string | null {
  if (!args.includes(FLAG)) return null;
  const why = problem(root, selection(args));
  return why && `${FLAG} refused: ${why}`;
}

/**
 * Runs Playwright with its list kept in `root`'s test-results (`env` wins over the shell's setting) and writes into the
 * list what it was made from. Returns Playwright's exit status.
 */
export function runKeepingList(root: string, args: string[], playwright: (env: Record<string, string>) => number): number {
  const before = checkout(root);
  // A run may write no list (`--list`, a bad option): the old one must not then pass for this run's.
  if (!args.includes(FLAG)) rmSync(listFile(root), { force: true });
  const status = playwright({ PLAYWRIGHT_LAST_RUN_OUTPUT_FILE: listFile(root) });
  const list = readList(root);
  // A list that still has its record is the one from before: this run wrote none.
  if (list && !list.madeFrom) {
    const after = checkout(root);
    const madeFrom: MadeFrom = { commit: before.commit === after.commit ? before.commit : null, clean: before.clean && after.clean, args: selection(args) };
    writeFileSync(listFile(root), `${JSON.stringify({ ...list, madeFrom }, null, 2)}\n`);
  }
  return status;
}
