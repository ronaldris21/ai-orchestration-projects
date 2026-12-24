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

/** The live CD run that `pnpm pipeline status` shows (CLK-168). `targets` are the environments it may deploy. */
export type CdLiveRun = { pid: number; host: string; mode: "loop" | "once"; targets: CdEnv[]; startedAt: string };

/** "cd: none live" | "cd: loop pid 123 since <t> → development". A missing run or a dead pid reads as none live. */
export function cdLiveLine(run: CdLiveRun | null, alive: boolean): string {
  if (!run || !alive) return "cd: none live";
  return `cd: ${run.mode} pid ${run.pid} since ${run.startedAt} → ${run.targets.join(", ")}`;
}

export const pairFor = (env: CdEnv): Pair => PAIRS.find((p) => p.env === env)!;
export const isCdEnv = (s: string): s is CdEnv => PAIRS.some((p) => p.env === s);

/** Image tags and `/api/health` versions carry the first 12 hex chars of the commit. */
export const short = (sha: string) => sha.slice(0, 12);
const HEX = /^[0-9a-f]{7,40}$/;
/** Same commit when one hash is a prefix of the other. Anything that isn't a hash (e.g. "unknown") matches nothing. */
export const sameCommit = (a: string | null, b: string | null): boolean =>
  !!a && !!b && HEX.test(a) && HEX.test(b) && (a.startsWith(b) || b.startsWith(a));

/**
 * `ok`: deployed and verified. `failed`: spent this commit's one attempt. `pinned`: CD held the tip back because the env
 * is pinned after a rollback (written once per tip, when it notifies). `unpinned`: a human cleared the pin and the
 * earlier failures (`pnpm run pipeline cd --unpin <env>`). `rolledback` / `rollbackfailed`: read-only views of CLK-2's
 * successful / unsuccessful `rollback` rows, whose `sha` here is the commit rolled back *from*.
 */
export type CdResult = "ok" | "failed" | "pinned" | "unpinned" | "rolledback" | "rollbackfailed";
const WRITTEN: readonly string[] = ["ok", "failed", "pinned", "unpinned"];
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

/**
 * The CD rows of deploys.tsv, plus every CLK-2 `rollback` row as a production event: `rolledback` when it succeeded,
 * `rollbackfailed` otherwise (sha = the commit rolled back from, prevSha = the target). A rollback that swapped app-prod
 * and then failed health or smoke leaves production on the target, so a failed row must pin as well. Everything else
 * (CLK-2's deploys, junk) is ignored.
 */
export function parseCdRecords(tsv: string): CdRecord[] {
  const out: CdRecord[] = [];
  for (const line of tsv.split("\n")) {
    const [time = "", action = "", sha = "", result = "", dur = "0", prevSha = "", failedStep = "", note = ""] = line.split("\t");
    if (action === "rollback") {
      const ok = result === "ok";
      out.push({
        time,
        action: "cd-production",
        sha: unclean(prevSha),
        result: ok ? "rolledback" : "rollbackfailed",
        durationS: Number(dur) || 0,
        prevSha: unclean(sha),
        failedStep: ok ? "" : unclean(failedStep),
        note: `pnpm pipeline rollback to ${short(unclean(sha)) || "?"}${ok ? "" : ` ${result || "failed"}`}`,
        branch: "main",
      });
      continue;
    }
    const env = action.startsWith("cd-") ? action.slice(3) : "";
    if (!isCdEnv(env) || !WRITTEN.includes(result) || !HEX.test(sha)) continue;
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

/** The env's records since a human last ran `--unpin` for it: an unpin clears earlier rollbacks and failures. */
export function sinceUnpin(records: readonly CdRecord[], env: CdEnv): CdRecord[] {
  const mine = records.filter((r) => r.action === `cd-${env}`);
  const i = mine.findLastIndex((r) => r.result === "unpinned");
  return mine.slice(i + 1);
}

export type Pin = { rollback: CdRecord; reason: string; noticed: boolean };

/**
 * Whether a rollback pins `tip` away from the env.
 * - A rollback that did not succeed, or from an unknown commit (empty `sha`), pins the env outright: whatever the tip, CD stays off until a human runs `--unpin`.
 *   The operator owns production while a rollback is broken.
 * - After a successful rollback, CD won't deploy the rolled-back commit again, nor any commit rolled back or failed on
 *   that env, until the branch moves to a new commit or a human runs `--unpin`.
 * `noticed`: CD already recorded (and notified) this pin for this tip.
 */
export function pinFor(records: readonly CdRecord[], pair: Pair, tip: string): Pin | null {
  const recent = sinceUnpin(records, pair.env);
  const broken = recent.findLast((r) => r.result === "rollbackfailed" || (r.result === "rolledback" && !r.sha));
  if (broken) {
    const after = recent.slice(recent.indexOf(broken) + 1);
    const reason =
      `pinned: \`pnpm pipeline rollback\` from ${short(broken.sha) || "?"} to ${short(broken.prevSha) || "?"} ${broken.result === "rolledback" ? "could not tell what ran before" : "did not succeed"}` +
      `${broken.failedStep ? ` (failed at ${broken.failedStep})` : ""} on ${broken.time.slice(0, 16)}Z; ` +
      `CD stays off ${pair.env} whatever the tip until \`pnpm run pipeline cd --unpin ${pair.env}\``;
    return { rollback: broken, reason, noticed: after.some((r) => r.result === "pinned" && sameCommit(r.sha, tip)) };
  }
  const rollback = recent.findLast((r) => r.result === "rolledback");
  if (!rollback) return null;
  const bad = recent.filter((r) => (r.result === "rolledback" || r.result === "failed") && sameCommit(r.sha, tip));
  if (!bad.length) return null;
  const after = recent.slice(recent.indexOf(rollback) + 1);
  const noticed = after.some((r) => r.result === "pinned" && sameCommit(r.sha, tip));
  const reason =
    `pinned after rollback of ${short(rollback.sha)} to ${short(rollback.prevSha)} on ${rollback.time.slice(0, 16)}Z: ` +
    `origin/${pair.branch} is still at ${short(tip)}, which was ${bad.some((r) => r.result === "rolledback") ? "rolled back" : "a failed deploy"}; ` +
    `waiting for a new commit or \`pnpm run pipeline cd --unpin ${pair.env}\``;
  return { rollback, reason, noticed };
}

export type Decision = { deploy: true; reason: string } | { deploy: false; reason: string; pin?: Pin };

export type DecideInput = {
  pair: Pair;
  /** origin/<branch> after the fetch; null if the branch doesn't exist. */
  tip: string | null;
  /** The `version` the environment's /api/health reports; null when it doesn't answer. */
  served: string | null;
  records: readonly CdRecord[];
  /** Ignore an earlier failed attempt at this commit (`--retry`, the manual way to try again). */
  retry?: boolean;
};

/**
 * Whether CD deploys `tip` to the environment now. A rollback pins the env (pinFor; `--retry` doesn't lift it, only a new
 * commit or `--unpin` does). One attempt per commit per environment: after a failed attempt it waits for a new commit
 * (or `--retry`, or `--unpin`). A successful attempt doesn't block: if something else replaced the commit
 * since (CLK-2's production deploy also ships main to testing), CD puts the tip back.
 */
export function decide({ pair, tip, served, records, retry = false }: DecideInput): Decision {
  if (!tip) return { deploy: false, reason: `origin/${pair.branch} does not exist` };
  if (sameCommit(served, tip)) return { deploy: false, reason: `up to date at ${short(tip)}` };
  const pin = pinFor(records, pair, tip);
  if (pin) return { deploy: false, reason: pin.reason, pin };
  const last = sinceUnpin(records, pair.env).findLast((r) => (r.result === "ok" || r.result === "failed") && sameCommit(r.sha, tip));
  if (last?.result === "failed" && !retry) {
    const why = `failed${last.failedStep ? ` at ${last.failedStep}` : ""}`;
    return { deploy: false, reason: `${short(tip)} ${why} on ${last.time.slice(0, 16)}Z; waiting for a new commit or a manual deploy` };
  }
  const now = served ? `serves ${short(served)}` : `:${pair.port} is down`;
  return { deploy: true, reason: `${now}, origin/${pair.branch} is at ${short(tip)}` };
}

/**
 * What a deploy reported. `busy`: another deploy held the lock, so this was not an attempt and the next cycle retries.
 * `lost`: the cd lock was lost before or during the deploy; also not an attempt, and never recorded.
 */
export type DeployOutcome = { result: "ok" | "failed" | "busy" | "lost"; failedStep?: string; note?: string; log?: string };

export type CycleDeps = {
  fetch: () => Promise<void>;
  tip: (branch: CdBranch) => Promise<string | null>;
  served: (pair: Pair) => Promise<string | null>;
  records: () => CdRecord[];
  record: (r: CdRecord) => void;
  deploy: (pair: Pair, sha: string) => Promise<DeployOutcome>;
  /** Rejects unless this run still holds the cd lock (the strict `lock.assertHeld`). */
  assertHeld: () => Promise<void>;
  notify: (title: string, message: string) => void;
  log: (msg: string) => void;
  now: () => number;
};

/** `dryRun`: no fetch, deploy, record or notification; each env's plan is logged as one line. */
export type CycleOptions = { only?: readonly CdEnv[]; retry?: boolean; dryRun?: boolean };

/** One line of `--dry-run` output: env, served commit, tip, action and reason. */
export function planLine(pair: Pair, served: string | null, tip: string | null, d: Decision): string {
  const action = d.deploy ? "DEPLOY" : d.pin ? "PINNED" : "skip";
  return `${pair.env.padEnd(11)} served ${(served ? short(served) : "down").padEnd(12)}  tip ${(tip ? short(tip) : "-").padEnd(12)}  ${action.padEnd(6)}  ${d.reason}`;
}
export type CycleEntry = { env: CdEnv; sha: string | null; decision: Decision; outcome?: DeployOutcome };

/**
 * One CD pass: fetch, then for each pair compare the branch tip with what the environment serves, and deploy where they
 * differ. Each environment's served version is read right before its decision, after any earlier deploy in the pass.
 */
export async function runCycle(deps: CycleDeps, opts: CycleOptions = {}): Promise<CycleEntry[]> {
  if (!opts.dryRun) await deps.fetch();
  const entries: CycleEntry[] = [];
  for (const pair of PAIRS) {
    if (opts.only && !opts.only.includes(pair.env)) continue;
    const tip = await deps.tip(pair.branch);
    const served = await deps.served(pair);
    const decision = decide({ pair, tip, served, records: deps.records(), retry: opts.retry });
    const entry: CycleEntry = { env: pair.env, sha: tip, decision };
    entries.push(entry);
    if (opts.dryRun) {
      deps.log(planLine(pair, served, tip, decision));
      continue;
    }
    if (!decision.deploy || !tip) {
      deps.log(`${pair.env.padEnd(11)} ${decision.reason}`);
      const pin = !decision.deploy ? decision.pin : undefined;
      if (pin && tip && !pin.noticed) {
        deps.record({ time: new Date(deps.now()).toISOString(), action: `cd-${pair.env}`, sha: tip, result: "pinned", durationS: 0, prevSha: served ?? "", failedStep: "", note: pin.reason, branch: pair.branch });
        deps.notify(`Hourglass CD: ${pair.env} pinned after rollback`, pin.reason);
      }
      continue;
    }
    deps.log(`${pair.env.padEnd(11)} DEPLOY ${short(tip)}: ${decision.reason}`);
    try {
      await deps.assertHeld();
    } catch (err) {
      entry.outcome = { result: "lost", note: err instanceof Error ? err.message : String(err) };
      deps.log(`${pair.env.padEnd(11)} cd lock lost before deploy; not an attempt`);
      return entries;
    }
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
    if (outcome.result === "lost") {
      deps.log(`${pair.env.padEnd(11)} cd lock lost during deploy${outcome.failedStep ? ` at ${outcome.failedStep}` : ""}; not an attempt, next pass retries`);
      return entries;
    }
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
  /** Set when a rollback holds the tip back (pinFor). */
  pin?: Pin | null;
};

/** One line of `pnpm pipeline status`'s continuous-deploy section. */
export function statusLine({ pair, tip, served, behind, last, pin }: StatusInput): string {
  let state: string;
  if (!tip) state = `no origin/${pair.branch}`;
  else if (!served) state = "DOWN";
  else if (sameCommit(served, tip)) state = "up to date";
  else if (behind !== null) state = `BEHIND by ${behind} commit${behind === 1 ? "" : "s"}`;
  else state = `DIFFERENT: serves a commit not on origin/${pair.branch}`;
  if (pin && tip && !sameCommit(served, tip)) {
    state += ` · PINNED after ${pin.rollback.result === "rollbackfailed" ? "a FAILED rollback" : "rollback"} ${short(pin.rollback.sha) || "?"} → ${short(pin.rollback.prevSha)} (${pin.rollback.time.slice(0, 16).replace("T", " ")}Z); --unpin ${pair.env} to release`;
  }
  const lastCd = last ? ` · last cd ${last.result} ${short(last.sha)} ${last.time.slice(0, 16).replace("T", " ")}Z` : "";
  return `${pair.env.padEnd(12)} ${pair.branch.padEnd(8)} tip ${(tip ? short(tip) : "-").padEnd(12)}  deployed ${(served ? short(served) : "-").padEnd(12)}  ${state}${lastCd}`;
}
