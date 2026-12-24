// Pure helpers for the deploy pipeline's records: .ai-setup/deploys.tsv, backup retention and rehearsal DB names.
// No I/O here, so every rule is unit-tested.
import { randomBytes } from "node:crypto";

/** `test-deploy`: a branch shipped to testing only (`--allow-branch`); it never installs anything in production. */
export type DeployAction = "deploy" | "test-deploy" | "rollback";
const ACTIONS: readonly string[] = ["deploy", "test-deploy", "rollback"];
export type DeployResult = "ok" | "failed";

/** One line of .ai-setup/deploys.tsv. `prevSha` is what app-prod ran before this action ("" when nothing did). */
export type DeployRecord = {
  time: string;
  action: DeployAction;
  sha: string;
  result: DeployResult;
  durationS: number;
  prevSha: string;
  failedStep: string;
  note: string;
  /** The branch the deploy ran from ("" in records written before this column existed). */
  branch: string;
};

export const DEPLOYS_HEADER = "time\taction\tsha\tresult\tduration_s\tprev_sha\tfailed_step\tnote\tbranch";

/** Empty fields are written as "-" so `column -t` keeps the columns aligned. */
const clean = (s: string) => s.replace(/[\t\r\n]+/g, " ").trim() || "-";
const unclean = (s: string) => (s === "-" ? "" : s);

export function formatRecord(r: DeployRecord): string {
  return [r.time, r.action, r.sha, r.result, String(r.durationS), clean(r.prevSha), clean(r.failedStep), clean(r.note), clean(r.branch)].join("\t");
}

export function parseRecords(tsv: string): DeployRecord[] {
  const out: DeployRecord[] = [];
  for (const line of tsv.split("\n")) {
    if (!line.trim() || line === DEPLOYS_HEADER) continue;
    const [time = "", action = "", sha = "", result = "", dur = "0", prevSha = "", failedStep = "", note = "", branch = ""] = line.split("\t");
    if (!ACTIONS.includes(action) || (result !== "ok" && result !== "failed")) continue;
    out.push({ time, action: action as DeployAction, sha, result, durationS: Number(dur) || 0, prevSha: unclean(prevSha), failedStep: unclean(failedStep), note: unclean(note), branch: unclean(branch) });
  }
  return out;
}

/** Image tags carry the first 12 hex chars of the commit: `hourglass:<sha12>`. */
export const tagOf = (sha: string) => sha.slice(0, 12);
export const sameCommit = (a: string, b: string) => a.length > 0 && b.length > 0 && (a.startsWith(b) || b.startsWith(a));

/**
 * The commit `pnpm pipeline rollback` returns production to, given the log and what app-prod runs now.
 * It returns what the deploy of the current commit replaced, or null if production was rolled back away from that since.
 * Otherwise it walks back through successful deploys: the newest successful deploy older than the one that installed the
 * current commit, skipping commits that were rolled back away from. Rolling back twice goes two deploys back,
 * never forth again. Commits that fail `eligible` (in practice: not on origin/main) are skipped too.
 * If app-prod was left on the image of a deploy that failed (e.g. killed mid-swap), the same holds for that deploy, and
 * the walk starts at the newest successful one. It never returns a commit without a successful deploy.
 * null when there is nothing older to go to, or the running commit isn't in the log at all.
 */
export function rollbackTarget(
  records: readonly DeployRecord[],
  currentSha: string,
  eligible: (sha: string) => boolean = () => true,
): string | null {
  const deploys = records.filter(goodDeploy);
  const rejected = new Set(records.filter((r) => r.action === "rollback" && r.result === "ok" && !sameCommit(r.prevSha, r.sha)).map((r) => r.prevSha));
  let i = -1;
  for (let k = deploys.length - 1; k >= 0; k--) {
    if (sameCommit(deploys[k]!.sha, currentSha)) {
      i = k;
      break;
    }
  }
  const own = records.filter((r) => r.action === "deploy" && sameCommit(r.sha, currentSha) && (i < 0 || r.result === "ok" || r.failedStep === "prod"));
  if (own.length === 0) return null;
  const installed = own.findLast((r) => r.prevSha && !sameCommit(r.prevSha, currentSha));
  const replaced = installed && deploys.find((r) => sameCommit(r.sha, installed.prevSha));
  const left = replaced && records.slice(records.indexOf(installed)).some((r) => r.action === "rollback" && r.result === "ok" && sameCommit(r.prevSha, replaced.sha));
  if (left) return null;
  if (replaced && eligible(replaced.sha)) return replaced.sha;
  for (let j = (i < 0 ? deploys.length : i) - 1; j >= 0; j--) {
    const sha = deploys[j]!.sha;
    if (!sameCommit(sha, currentSha) && ![...rejected].some((x) => sameCommit(x, sha)) && eligible(sha)) return sha;
  }
  return null;
}

/** `prod-<YYYYMMDDTHHMMSSZ>-<sha12>.dump`. Sorting the names sorts them by time. */
export const BACKUP_NAME = /^prod-(\d{8}T\d{6}Z)-([0-9a-f]{7,40})\.dump$/;

export function backupName(at: Date, sha: string): string {
  const stamp = at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `prod-${stamp}-${tagOf(sha)}.dump`;
}

/** Backup files to delete so that only the newest `keep` remain. Files that don't match the pattern are never touched. */
export function backupsToPrune(names: readonly string[], keep = 10): string[] {
  const backups = names.filter((n) => BACKUP_NAME.test(n)).sort();
  return backups.slice(0, Math.max(0, backups.length - keep));
}

/** `rehearsal_<sha12>_<epoch ms>_<hex>`: unique per run. A live run holds an advisory lock on its name, so sweeps skip it. */
export const REHEARSAL_NAME = /^rehearsal_[0-9a-f]{12}_(\d{13})_[0-9a-f]{6}$/;

export function rehearsalDbName(sha: string, now = Date.now()): string {
  return `rehearsal_${tagOf(sha)}_${now}_${randomBytes(3).toString("hex")}`;
}

/**
 * The message a refused second deploy prints. The lock holder is a Postgres session whose application_name is
 * `hglock <name> pid=<pid>@<host>` (scripts/lib/lock.ts); `since` is when that session started.
 */
export function busyMessage(holder: { backendPid: number; applicationName: string; since: string } | null): string {
  if (!holder) return "deploy in progress by another process; nothing was changed";
  const m = /pid=(\d+)(?:@(\S+))?/.exec(holder.applicationName);
  const who = m ? `${m[1]}${m[2] ? ` on ${m[2]}` : ""}` : `backend ${holder.backendPid}`;
  return `deploy in progress by ${who} since ${holder.since}; nothing was changed`;
}

export type DeployTarget = "testing" | "production";

/** The branch each environment deploys from (TEAM.md → Code flow: ticket → dev → testing → main). */
export const RELEASE_BRANCH: Record<DeployTarget, string> = { testing: "testing", production: "main" };

export type GateInput = {
  target: DeployTarget;
  /** `git rev-parse --abbrev-ref HEAD`: the branch name, or "HEAD" when detached (CLK-45's deploy worktrees are). */
  branch: string;
  dirty: boolean;
  sha: string;
  /** `git rev-parse origin/<release branch>` ("" if unknown) */
  originTip: string;
};

/**
 * Why `sha` may not be deployed to `target`, or null. Each env only takes a clean tree whose HEAD is exactly the
 * origin tip of its branch (reviewed, merged and pushed), checked out on that branch or detached at that commit.
 */
export function deployBlockedReason(g: GateInput): string | null {
  const want = RELEASE_BRANCH[g.target];
  if (g.dirty) return "tracked files have uncommitted changes";
  if (g.branch !== want && g.branch !== "HEAD") return `branch "${g.branch}" is not ${want}`;
  if (!g.originTip) return `origin/${want} is unknown (git fetch first)`;
  if (g.sha !== g.originTip) return `HEAD ${tagOf(g.sha)} is not the tip of origin/${want} (${tagOf(g.originTip)}): push it or fetch first`;
  return null;
}

/** The deploy's test hooks (read in pipeline.ts). Any other `HOURGLASS_DEPLOY_*` variable is treated as one too. */
export const DEPLOY_TEST_HOOKS = [
  "HOURGLASS_DEPLOY_FAIL_AT",
  "HOURGLASS_DEPLOY_SLOW_PHASE",
  "HOURGLASS_DEPLOY_SLOW_S",
  "HOURGLASS_DEPLOY_BREAK_SMOKE",
  "HOURGLASS_DEPLOY_BREAK_REGRESSION",
  "HOURGLASS_DEPLOY_REGRESSION_SPEC",
] as const;

/** The test hooks set (non-empty) in `env`. `HOURGLASS_DEPLOY` itself (the migrator's production flag) is not one. */
export function testHooksSet(env: Readonly<Record<string, string | undefined>>): string[] {
  return Object.keys(env)
    .filter((k) => k.startsWith("HOURGLASS_DEPLOY_") && (env[k] ?? "") !== "")
    .sort();
}

/**
 * Why a run with test hooks set may not start, or null. Hooks fail, stall or break a deploy on purpose: production
 * (deploy or rollback) refuses them all; testing takes them only with `--allow-branch`. Checked before the lock.
 */
export function testHookRefusal(hooks: readonly string[], target: DeployTarget, allowBranch: boolean): string | null {
  if (hooks.length === 0) return null;
  if (target === "production") return `test hooks are refused for production (${hooks.join(", ")}): unset them`;
  if (!allowBranch) return `test hooks (${hooks.join(", ")}) are accepted on testing only with --allow-branch`;
  return null;
}

/** A deploy that reached production and passed: its commit is a version that ran there. */
export const goodDeploy = (r: DeployRecord) => r.action === "deploy" && r.result === "ok";

const servesProduction = (r: DeployRecord) => r.action === "deploy" || r.action === "rollback";

/**
 * Which deploy put `runningSha` on `env`: the newest successful record for that commit (a production deploy also
 * deployed testing; a rollback counts for production). null if the log has none.
 */
export function deployedBy(records: readonly DeployRecord[], env: DeployTarget, runningSha: string): DeployRecord | null {
  const counts = (r: DeployRecord) => (env === "production" ? servesProduction(r) : r.action === "deploy" || r.action === "test-deploy");
  return records.findLast((r) => r.result === "ok" && counts(r) && sameCommit(r.sha, runningSha)) ?? null;
}

/** The deploy or rollback after which production last served a commit for certain, or null. */
export const lastServed = (records: readonly DeployRecord[]): DeployRecord | null =>
  records.findLast((r) => r.result === "ok" && servesProduction(r)) ?? null;

/** The note of a rollback whose target a person named with `--to`. A plain rollback reads it back. */
export const namedNote = (user: string, ran: string) => `operator ${user} named the target; running image: ${ran}`;

/** Whether a `--to` moved production since its last good deploy: then only a person knows which version is the right one. */
const movedByName = (records: readonly DeployRecord[]) =>
  records.slice(records.findLastIndex(goodDeploy) + 1).some((r) => r.action === "rollback" && r.result === "ok" && r.note.startsWith("operator "));

/** The step a failed rollback records. It says more when production stayed on the version it was leaving. */
export const rollbackEndedAt = (step: string, swapStarted: boolean, putBack: boolean) =>
  putBack ? `${step} (put back)` : step === "swap" && !swapStarted ? "swap (not started)" : step;

const leftOnTarget = (r: DeployRecord) => r.action === "rollback" && r.result === "failed" && (r.failedStep === "swap" || r.failedStep === "smoke");

/** The commit to put production back on when nobody can tell what it runs: `lastServed`, or where a later failed rollback was going. */
export const restartTarget = (records: readonly DeployRecord[]): string =>
  records.findLast((r) => (r.result === "ok" && servesProduction(r)) || leftOnTarget(r))?.sha ?? "";

export const utcMinute = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

export const rollbackCommand = (sha: string) => `pnpm run pipeline rollback --env production --to ${tagOf(sha)}`;

export type RollbackChoice = { target: string; deployedAt: string; tested: boolean } | { refuse: string };

/** The hint of a refusal that has no version to list. contract-floor.ts drops it when no version works at all. */
export const NAME_ONE = ` A person can name one: ${rollbackCommand("<sha12>")}`;

/**
 * Where a rollback goes, or why it refuses. Plain: `rollbackTarget`, unless nobody can tell what production runs or its
 * newest swap failed or a `--to` moved it since its last good deploy: then a person names the target with `to`. `to` takes any commit
 * with a good production deploy that is `eligible`; `tested` says whether it ever met today's schema.
 */
export function rollbackChoice(records: readonly DeployRecord[], { current, reason }: { current: string; reason: string }, to: string | undefined, eligible: (sha: string) => boolean): RollbackChoice {
  const served = lastServed(records)?.sha ?? "";
  const swap = records.findLast((r) => servesProduction(r) && (r.result === "ok" || (r.action === "deploy" && r.failedStep === "prod")));
  if (to) return namedTarget(records, to, eligible, [current, served, swap?.prevSha ?? ""]);
  if (!current) {
    const back = restartTarget(records);
    const next = served && eligible(back) ? ` Once docker answers, the owner runs, in a terminal: ${rollbackCommand(back)}` : "";
    return { refuse: `cannot tell what production runs: ${reason}. Nothing was changed.${next}` };
  }
  const failedDeploy = swap?.result === "failed" && !sameCommit(swap.sha, current) && sameCommit(swap.prevSha, current);
  const failedRollback = !sameCommit(served, current) && sameCommit(restartTarget(records), current);
  if (failedDeploy || failedRollback) {
    const restart = "target" in namedTarget(records, current, eligible, []) ? ` To restart it: ${rollbackCommand(current)}` : "";
    return { refuse: `production is already on, or was being put back to, ${tagOf(current)}.${restart}` };
  }
  const ran = goodDeploys(records);
  const others = ran.filter((r) => !sameCommit(r.sha, current) && eligible(r.sha));
  const older = others.filter((r) => ran.indexOf(r) > ran.findIndex((x) => sameCommit(x.sha, current)));
  const byName = (list: DeployRecord[]) =>
    `Nothing was changed. A person names the version, in a terminal:${list.map((r) => `\n  deployed ${utcMinute(r.time)}: ${rollbackCommand(r.sha)}`).join("")}`;
  if (others.length && movedByName(records)) return { refuse: `a --to moved production since its last good deploy, so a plain rollback could pick the wrong version. ${byName(others)}` };
  const target = rollbackTarget(records, current, eligible);
  if (!target && older.length) return { refuse: `no version is certain to be the right one before ${tagOf(current)}. ${byName(older)}` };
  return target ? { target, deployedAt: "", tested: true } : { refuse: `nothing to roll back to: no successful deploy of an origin/main commit older than the running ${tagOf(current)}.${NAME_ONE}` };
}

/** The newest good production deploy of each commit, newest first. */
function goodDeploys(records: readonly DeployRecord[]): DeployRecord[] {
  const newestOf = new Map(records.filter(goodDeploy).map((r) => [tagOf(r.sha), r]));
  return [...newestOf.values()].sort((a, b) => b.time.localeCompare(a.time));
}

function namedTarget(records: readonly DeployRecord[], to: string, eligible: (sha: string) => boolean, tested: readonly string[]): RollbackChoice {
  const ran = goodDeploys(records);
  const found = ran.find((r) => sameCommit(r.sha, to));
  if (found && eligible(found.sha)) return { target: found.sha, deployedAt: found.time, tested: tested.some((sha) => sameCommit(sha, found.sha)) };
  const why = found ? `${tagOf(to)} is not on origin/main, or docker lists no image of it` : `production never ran ${tagOf(to)}`;
  const list = ran.filter((r) => eligible(r.sha)).slice(0, 3).map((r) => `\n  ${tagOf(r.sha)}  deployed ${utcMinute(r.time)}`);
  return { refuse: `${why}. Nothing was changed.${list.length ? `\nIt would accept:${list.join("")}` : ""}` };
}

export type TableCounts = Record<string, number>;

/** Differences between two row-count snapshots: a restored backup must match production's snapshot exactly. */
export function countMismatches(expected: TableCounts, actual: TableCounts): string[] {
  const tables = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
  return tables
    .filter((t) => expected[t] !== actual[t])
    .map((t) => `${t}: production ${expected[t] ?? "missing"}, restored ${actual[t] ?? "missing"}`);
}

/** What the rehearsal refuses: a table that disappeared or lost rows during migration (expand/contract forbids both). */
export function dataLossProblems(before: TableCounts, after: TableCounts): string[] {
  const problems: string[] = [];
  for (const [table, n] of Object.entries(before)) {
    const m = after[table];
    if (m === undefined) problems.push(`table ${table} disappeared`);
    else if (m < n) problems.push(`table ${table} lost rows (${n} → ${m})`);
  }
  return problems;
}
