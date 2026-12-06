import { describe, expect, it } from "vitest";
import {
  type CdBranch,
  type CdRecord,
  type CycleDeps,
  DEPLOYS_HEADER,
  type DeployOutcome,
  PAIRS,
  type Pair,
  decide,
  formatCdRecord,
  pairFor,
  parseCdRecords,
  runCycle,
  sameCommit,
  statusLine,
} from "./plan";

const A = "aaaaaaaaaaaa1111111111111111111111111111";
const B = "bbbbbbbbbbbb2222222222222222222222222222";
const C = "cccccccccccc3333333333333333333333333333";
const dev = pairFor("development");

const rec = (over: Partial<CdRecord>): CdRecord => ({
  time: "2026-12-05T23:00:00.000Z",
  action: "cd-development",
  sha: A,
  result: "ok",
  durationS: 10,
  prevSha: "",
  failedStep: "",
  note: "",
  branch: "dev",
  ...over,
});

describe("PAIRS", () => {
  it("maps each long-lived branch to its environment and port, production first", () => {
    expect(PAIRS.map((p) => `${p.branch}->${p.env}:${p.port}`)).toEqual(["main->production:3200", "testing->testing:3100", "dev->development:3000"]);
  });
});

describe("sameCommit", () => {
  it("matches a 12-char health version against the full hash", () => {
    expect(sameCommit(A.slice(0, 12), A)).toBe(true);
    expect(sameCommit(A, B.slice(0, 12))).toBe(false);
  });
  it("never matches a non-hash or nothing", () => {
    expect(sameCommit("unknown", A)).toBe(false);
    expect(sameCommit(null, A)).toBe(false);
    expect(sameCommit("", "")).toBe(false);
  });
});

describe("decide", () => {
  it("skips an environment that already serves the tip", () => {
    expect(decide({ pair: dev, tip: A, served: A.slice(0, 12), records: [] })).toEqual({ deploy: false, reason: "up to date at aaaaaaaaaaaa" });
  });

  it("deploys when the environment serves an older commit", () => {
    const d = decide({ pair: dev, tip: B, served: A.slice(0, 12), records: [] });
    expect(d.deploy).toBe(true);
    expect(d.reason).toBe("serves aaaaaaaaaaaa, origin/dev is at bbbbbbbbbbbb");
  });

  it("deploys when the environment is down", () => {
    expect(decide({ pair: dev, tip: A, served: null, records: [] })).toEqual({ deploy: true, reason: ":3000 is down, origin/dev is at aaaaaaaaaaaa" });
  });

  it("makes one attempt per commit: a failed commit waits for a new commit", () => {
    const records = [rec({ sha: B, result: "failed", failedStep: "build" })];
    const d = decide({ pair: dev, tip: B, served: A, records });
    expect(d.deploy).toBe(false);
    expect(d.reason).toMatch(/^bbbbbbbbbbbb failed at build on .*; waiting for a new commit or a manual deploy$/);
    expect(decide({ pair: dev, tip: C, served: A, records }).deploy).toBe(true);
  });

  it("does not re-check a commit whose deploy was skipped as unavailable", () => {
    const records = [rec({ action: "cd-testing", branch: "testing", sha: B, result: "skipped", note: "no deploy yet" })];
    expect(decide({ pair: pairFor("testing"), tip: B, served: A, records }).deploy).toBe(false);
  });

  it("--retry ignores the earlier failed attempt", () => {
    const records = [rec({ sha: B, result: "failed" })];
    expect(decide({ pair: dev, tip: B, served: A, records, retry: true }).deploy).toBe(true);
  });

  it("puts the tip back after something else replaced a successful deploy", () => {
    const records = [rec({ action: "cd-testing", branch: "testing", sha: B, result: "ok" })];
    expect(decide({ pair: pairFor("testing"), tip: B, served: C, records }).deploy).toBe(true);
  });

  it("only counts attempts for the same environment", () => {
    const records = [rec({ action: "cd-testing", branch: "testing", sha: B, result: "failed" })];
    expect(decide({ pair: dev, tip: B, served: A, records }).deploy).toBe(true);
  });

  it("skips a branch that doesn't exist on origin", () => {
    expect(decide({ pair: dev, tip: null, served: A, records: [] })).toEqual({ deploy: false, reason: "origin/dev does not exist" });
  });
});

describe("deploys.tsv rows", () => {
  it("round-trips a CD record in CLK-2's column layout", () => {
    const r = rec({ result: "failed", failedStep: "migrate", note: "tab\there", prevSha: "" });
    const line = formatCdRecord(r);
    expect(line.split("\t")).toHaveLength(DEPLOYS_HEADER.split("\t").length);
    expect(parseCdRecords(`${DEPLOYS_HEADER}\n${line}\n`)).toEqual([{ ...r, note: "tab here" }]);
  });

  it("ignores CLK-2's own rows and junk", () => {
    const tsv = [
      DEPLOYS_HEADER,
      `2026-12-05T20:00:00Z\tdeploy\t${A}\tok\t300\t-\t-\t-\tmain`,
      `2026-12-05T20:00:00Z\tcd-staging\t${A}\tok\t1\t-\t-\t-\tdev`,
      `2026-12-05T20:00:00Z\tcd-testing\tnot-a-sha\tok\t1\t-\t-\t-\ttesting`,
      formatCdRecord(rec({})),
    ].join("\n");
    expect(parseCdRecords(tsv)).toEqual([rec({})]);
  });
});

/** A scripted world: origin tips, what each port serves, and a deployer that can be told to fail. */
function world(opts: { tips: Partial<Record<CdBranch, string>>; served: Record<number, string | null>; outcome?: (p: Pair) => DeployOutcome }) {
  const records: CdRecord[] = [];
  const deploys: string[] = [];
  const notes: string[] = [];
  const logs: string[] = [];
  let fetches = 0;
  const deps: CycleDeps = {
    fetch: async () => void fetches++,
    tip: async (b) => opts.tips[b] ?? null,
    served: async (p) => opts.served[p.port] ?? null,
    records: () => records,
    record: (r) => void records.push(r),
    deploy: async (p, sha) => {
      deploys.push(`${p.env}@${sha.slice(0, 12)}`);
      const o = opts.outcome?.(p) ?? { result: "ok" };
      if (o.result === "ok") opts.served[p.port] = sha.slice(0, 12);
      return o;
    },
    notify: (title, msg) => void notes.push(`${title}: ${msg}`),
    log: (m) => void logs.push(m),
    now: () => Date.parse("2026-12-05T23:30:00Z"),
  };
  return { deps, records, deploys, notes, logs, fetches: () => fetches };
}

describe("runCycle", () => {
  it("fetches, then deploys only the environments behind their branch", async () => {
    const w = world({ tips: { main: A, testing: B, dev: C }, served: { 3200: A.slice(0, 12), 3100: A.slice(0, 12), 3000: null } });
    await runCycle(w.deps);
    expect(w.fetches()).toBe(1);
    expect(w.deploys).toEqual(["testing@bbbbbbbbbbbb", "development@cccccccccccc"]);
    expect(w.records.map((r) => `${r.action} ${r.result} prev=${r.prevSha || "-"}`)).toEqual(["cd-testing ok prev=aaaaaaaaaaaa", "cd-development ok prev=-"]);
    expect(w.notes).toEqual([]);
  });

  it("is a no-op when everything is up to date", async () => {
    const w = world({ tips: { main: A, testing: A, dev: A }, served: { 3200: A, 3100: A, 3000: A } });
    await runCycle(w.deps);
    expect(w.deploys).toEqual([]);
    expect(w.records).toEqual([]);
  });

  it("tries a failing commit once, notifies once, and stays quiet until a new commit", async () => {
    const w = world({
      tips: { dev: B },
      served: { 3000: A },
      outcome: () => ({ result: "failed", failedStep: "migrate", note: "boom", log: "/x.log" }),
    });
    await runCycle(w.deps, { only: ["development"] });
    await runCycle(w.deps, { only: ["development"] });
    await runCycle(w.deps, { only: ["development"] });
    expect(w.deploys).toEqual(["development@bbbbbbbbbbbb"]);
    expect(w.notes).toEqual([
      "Hourglass CD: development deploy failed: bbbbbbbbbbbb from origin/dev failed at migrate: boom (log: /x.log). CD will not retry this commit.",
    ]);
    expect(w.records).toHaveLength(1);
  });

  it("deploys the next commit after a failed one", async () => {
    const tips: Partial<Record<CdBranch, string>> = { dev: B };
    let fail = true;
    const w = world({ tips, served: { 3000: A }, outcome: () => (fail ? { result: "failed" } : { result: "ok" }) });
    await runCycle(w.deps, { only: ["development"] });
    tips.dev = C;
    fail = false;
    await runCycle(w.deps, { only: ["development"] });
    expect(w.deploys).toEqual(["development@bbbbbbbbbbbb", "development@cccccccccccc"]);
    expect(w.records.map((r) => r.result)).toEqual(["failed", "ok"]);
  });

  it("records a deploy that claims success while the port serves something else as failed", async () => {
    const w = world({ tips: { dev: B }, served: { 3000: A } });
    w.deps.deploy = async () => ({ result: "ok" }); // reports success, but :3000 still serves A
    await runCycle(w.deps, { only: ["development"] });
    expect(w.records[0]).toMatchObject({ result: "failed", failedStep: "verify", note: "deploy reported success but :3000 serves aaaaaaaaaaaa" });
    expect(w.notes).toHaveLength(1);
  });

  it("does not spend the attempt when another deploy holds the lock", async () => {
    let busy = true;
    const w = world({ tips: { testing: B }, served: { 3100: A }, outcome: () => (busy ? { result: "busy" } : { result: "ok" }) });
    await runCycle(w.deps, { only: ["testing"] });
    busy = false;
    await runCycle(w.deps, { only: ["testing"] });
    expect(w.deploys).toEqual(["testing@bbbbbbbbbbbb", "testing@bbbbbbbbbbbb"]);
    expect(w.records.map((r) => r.result)).toEqual(["ok"]);
  });

  it("records a skipped deploy without notifying", async () => {
    const w = world({ tips: { main: B }, served: { 3200: A }, outcome: () => ({ result: "skipped", note: "pnpm pipeline deploy is not on this commit yet (CLK-2)" }) });
    await runCycle(w.deps, { only: ["production"] });
    expect(w.records[0]).toMatchObject({ action: "cd-production", result: "skipped", branch: "main" });
    expect(w.notes).toEqual([]);
  });

  it("turns a thrown deploy error into a failed attempt", async () => {
    const w = world({ tips: { dev: B }, served: { 3000: A } });
    w.deps.deploy = async () => {
      throw new Error("docker not running");
    };
    await runCycle(w.deps, { only: ["development"] });
    expect(w.records[0]).toMatchObject({ result: "failed", failedStep: "cd", note: "docker not running" });
  });

  it("re-reads testing after a production deploy that also replaced testing", async () => {
    const served: Record<number, string | null> = { 3200: A, 3100: B };
    const w = world({ tips: { main: C, testing: B }, served });
    w.deps.deploy = async (p, sha) => {
      w.deploys.push(`${p.env}@${sha.slice(0, 12)}`);
      if (p.env === "production") served[3200] = served[3100] = sha.slice(0, 12); // CLK-2: testing gets main too
      else served[p.port] = sha.slice(0, 12);
      return { result: "ok" };
    };
    await runCycle(w.deps, { only: ["production", "testing"] });
    expect(w.deploys).toEqual(["production@cccccccccccc", "testing@bbbbbbbbbbbb"]);
    expect(served[3100]).toBe(B.slice(0, 12));
  });
});

describe("statusLine", () => {
  it("says up to date, behind, down or different", () => {
    expect(statusLine({ pair: dev, tip: A, served: A.slice(0, 12), behind: 0 })).toMatch(/development\s+dev\s+tip aaaaaaaaaaaa\s+deployed aaaaaaaaaaaa\s+up to date$/);
    expect(statusLine({ pair: dev, tip: B, served: A, behind: 3, last: rec({}) })).toMatch(/BEHIND by 3 commits · last cd ok aaaaaaaaaaaa 2026-12-05 23:00Z$/);
    expect(statusLine({ pair: dev, tip: B, served: null, behind: null })).toMatch(/deployed -\s+DOWN$/);
    expect(statusLine({ pair: dev, tip: B, served: A, behind: null })).toMatch(/DIFFERENT: serves a commit not on origin\/dev$/);
  });
});
