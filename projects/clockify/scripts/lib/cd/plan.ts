// Continuous deploy (CLK-45): the pure rules. Which environment tracks which branch, whether a branch tip needs a deploy,
// how a CD attempt is recorded, and how one CD cycle runs. No I/O here: the cycle takes its git, health, deploy, record
// and notify steps as injected functions, so every rule is unit tested with fakes (plan.test.ts).

export type CdEnv = "development" | "testing" | "production";
export type CdBranch = "dev" | "testing" | "main";
export type Pair = { branch: CdBranch; env: CdEnv; port: number };

/**
 * The fixed branch → environment map (TEAM.md → Code flow). Nothing outside this list can be deployed by CD: no branch
 * or environment name is ever taken from input. Production comes first because CLK-2's production deploy also ships the
 * same commit to testing; testing is checked after it, so it goes back to the `testing` tip in the same cycle.
 */
export const PAIRS: readonly Pair[] = [
  { branch: "main", env: "production", port: 3200 },
  { branch: "testing", env: "testing", port: 3100 },
  { branch: "dev", env: "development", port: 3000 },
];

export const pairFor = (env: CdEnv): Pair => PAIRS.find((p) => p.env === env)!;
export const isCdEnv = (s: string): s is CdEnv => PAIRS.some((p) => p.env === s);

/** Image tags and `/api/health` versions carry the first 12 hex chars of the commit. */
export const short = (sha: string) => sha.slice(0, 12);
const HEX = /^[0-9a-f]{7,40}$/;
/** Same commit when one hash is a prefix of the other. Anything that isn't a hash (e.g. "unknown") matches nothing. */
export const sameCommit = (a: string | null, b: string | null): boolean =>
  !!a && !!b && HEX.test(a) && HEX.test(b) && (a.startsWith(b) || b.startsWith(a));

/** `ok`: deployed and verified. `failed`: spent this commit's one attempt. `skipped`: no deploy exists for it yet. */
export type CdResult = "ok" | "failed" | "skipped";
export type CdAction = `cd-${CdEnv}`;

/**
 * One CD attempt: a row of .ai-setup/deploys.tsv in CLK-2's column layout. The `cd-<env>` action keeps these rows out
 * of CLK-2's own records (its parser skips actions it doesn't know), so CD never affects deploy history or rollback.
 */
export type CdRecord = {
  time: string;
  action: CdAction;
  sha: string;
  result: CdResult;
  durationS: number;
  /** What the environment served before the attempt ("" when it was down). */
  prevSha: string;
  failedStep: string;
  note: string;
  branch: CdBranch;
};

/** Same header as CLK-2's deploys.tsv, so both write one file. */
export const DEPLOYS_HEADER = "time\taction\tsha\tresult\tduration_s\tprev_sha\tfailed_step\tnote\tbranch";

const clean = (s: string) => s.replace(/[\t\r\n]+/g, " ").trim() || "-";
const unclean = (s: string) => (s === "-" ? "" : s);

export function formatCdRecord(r: CdRecord): string {
  return [r.time, r.action, r.sha, r.result, String(r.durationS), clean(r.prevSha), clean(r.failedStep), clean(r.note), clean(r.branch)].join("\t");
}

/** The CD rows of deploys.tsv. Every other row (CLK-2's deploys and rollbacks, malformed lines) is ignored. */
export function parseCdRecords(tsv: string): CdRecord[] {
  const out: CdRecord[] = [];
  for (const line of tsv.split("\n")) {
    const [time = "", action = "", sha = "", result = "", dur = "0", prevSha = "", failedStep = "", note = ""] = line.split("\t");
    const env = action.startsWith("cd-") ? action.slice(3) : "";
    if (!isCdEnv(env) || !["ok", "failed", "skipped"].includes(result) || !HEX.test(sha)) continue;
    out.push({
      time,
      action: `cd-${env}`,
      sha,
      result: result as CdResult,
      durationS: Number(dur) || 0,
      prevSha: unclean(prevSha),
      failedStep: unclean(failedStep),
      note: unclean(note),
      branch: pairFor(env).branch,
    });
  }
  return out;
}

export const lastAttempt = (records: readonly CdRecord[], env: CdEnv, sha?: string): CdRecord | undefined =>
  records.findLast((r) => r.action === `cd-${env}` && (sha === undefined || sameCommit(r.sha, sha)));

export type Decision = { deploy: true; reason: string } | { deploy: false; reason: string };

export type DecideInput = {
  pair: Pair;
  /** origin/<branch> after the fetch; null if the branch doesn't exist. */
  tip: string | null;
  /** The `version` the environment's /api/health reports; null when it doesn't answer. */
  served: string | null;
  records: readonly CdRecord[];
  /** Ignore an earlier failed or skipped attempt at this commit (`--retry`, the manual way to try again). */
  retry?: boolean;
};

/**
 * Whether CD deploys `tip` to the environment now. One attempt per commit per environment: after a failed attempt it
 * waits for a new commit (or `--retry`). A successful attempt doesn't block: if something else replaced the commit
 * since (CLK-2's production deploy also ships main to testing), CD puts the tip back.
 */
export function decide({ pair, tip, served, records, retry = false }: DecideInput): Decision {
  if (!tip) return { deploy: false, reason: `origin/${pair.branch} does not exist` };
  if (sameCommit(served, tip)) return { deploy: false, reason: `up to date at ${short(tip)}` };
  const last = lastAttempt(records, pair.env, tip);
  if (last && last.result !== "ok" && !retry) {
    const why = last.result === "failed" ? `failed${last.failedStep ? ` at ${last.failedStep}` : ""}` : `was skipped (${last.note})`;
    return { deploy: false, reason: `${short(tip)} ${why} on ${last.time.slice(0, 16)}Z; waiting for a new commit or a manual deploy` };
  }
  const now = served ? `serves ${short(served)}` : `:${pair.port} is down`;
  return { deploy: true, reason: `${now}, origin/${pair.branch} is at ${short(tip)}` };
}

/** What a deploy reported. `busy`: another deploy held the lock, so this was not an attempt and the next cycle retries. */
export type DeployOutcome = { result: CdResult | "busy"; failedStep?: string; note?: string; log?: string };

export type CycleDeps = {
  fetch: () => Promise<void>;
  tip: (branch: CdBranch) => Promise<string | null>;
  served: (pair: Pair) => Promise<string | null>;
  records: () => CdRecord[];
  record: (r: CdRecord) => void;
  deploy: (pair: Pair, sha: string) => Promise<DeployOutcome>;
  notify: (title: string, message: string) => void;
  log: (msg: string) => void;
  now: () => number;
};

export type CycleOptions = { only?: readonly CdEnv[]; retry?: boolean };
export type CycleEntry = { env: CdEnv; sha: string | null; decision: Decision; outcome?: DeployOutcome };

/**
 * One CD pass: fetch, then for each pair compare the branch tip with what the environment serves, and deploy where they
 * differ. Each environment's served version is read right before its decision, after any earlier deploy in the pass.
 */
export async function runCycle(deps: CycleDeps, opts: CycleOptions = {}): Promise<CycleEntry[]> {
  await deps.fetch();
  const entries: CycleEntry[] = [];
  for (const pair of PAIRS) {
    if (opts.only && !opts.only.includes(pair.env)) continue;
    const tip = await deps.tip(pair.branch);
    const served = await deps.served(pair);
    const decision = decide({ pair, tip, served, records: deps.records(), retry: opts.retry });
    const entry: CycleEntry = { env: pair.env, sha: tip, decision };
    entries.push(entry);
    if (!decision.deploy || !tip) {
      deps.log(`${pair.env.padEnd(11)} ${decision.reason}`);
      continue;
    }
    deps.log(`${pair.env.padEnd(11)} DEPLOY ${short(tip)}: ${decision.reason}`);
    const t0 = deps.now();
    let outcome: DeployOutcome;
    try {
      outcome = await deps.deploy(pair, tip);
    } catch (err) {
      outcome = { result: "failed", failedStep: "cd", note: err instanceof Error ? err.message : String(err) };
    }
    if (outcome.result === "ok") {
      const after = await deps.served(pair);
      if (!sameCommit(after, tip)) {
        outcome = { ...outcome, result: "failed", failedStep: "verify", note: `deploy reported success but :${pair.port} serves ${after ? short(after) : "nothing"}` };
      }
    }
    entry.outcome = outcome;
    if (outcome.result === "busy") {
      deps.log(`${pair.env.padEnd(11)} another deploy holds the lock; not an attempt, next cycle tries again`);
      continue;
    }
    deps.record({
      time: new Date(t0).toISOString(),
      action: `cd-${pair.env}`,
      sha: tip,
      result: outcome.result,
      durationS: Math.round((deps.now() - t0) / 1000),
      prevSha: served ?? "",
      failedStep: outcome.failedStep ?? "",
      note: outcome.note ?? "",
      branch: pair.branch,
    });
    const where = outcome.log ? ` (log: ${outcome.log})` : "";
    if (outcome.result === "ok") deps.log(`${pair.env.padEnd(11)} DEPLOYED ${short(tip)} on :${pair.port}${where}`);
    else if (outcome.result === "skipped") deps.log(`${pair.env.padEnd(11)} SKIPPED ${short(tip)}: ${outcome.note ?? ""}${where}`);
    else {
      const msg = `${short(tip)} from origin/${pair.branch} failed${outcome.failedStep ? ` at ${outcome.failedStep}` : ""}: ${outcome.note ?? "see log"}${where}. CD will not retry this commit.`;
      deps.log(`${pair.env.padEnd(11)} FAILED ${msg}`);
      deps.notify(`Hourglass CD: ${pair.env} deploy failed`, msg);
    }
  }
  return entries;
}

export type StatusInput = {
  pair: Pair;
  tip: string | null;
  served: string | null;
  /** Commits from the served commit to the tip; null when the served commit isn't on the branch (or unknown). */
  behind: number | null;
  last?: CdRecord;
};

/** One line of `pnpm pipeline status`'s continuous-deploy section. */
export function statusLine({ pair, tip, served, behind, last }: StatusInput): string {
  let state: string;
  if (!tip) state = `no origin/${pair.branch}`;
  else if (!served) state = "DOWN";
  else if (sameCommit(served, tip)) state = "up to date";
  else if (behind !== null) state = `BEHIND by ${behind} commit${behind === 1 ? "" : "s"}`;
  else state = `DIFFERENT: serves a commit not on origin/${pair.branch}`;
  const lastCd = last ? ` · last cd ${last.result} ${short(last.sha)} ${last.time.slice(0, 16).replace("T", " ")}Z` : "";
  return `${pair.env.padEnd(12)} ${pair.branch.padEnd(8)} tip ${(tip ? short(tip) : "-").padEnd(12)}  deployed ${(served ? short(served) : "-").padEnd(12)}  ${state}${lastCd}`;
}
