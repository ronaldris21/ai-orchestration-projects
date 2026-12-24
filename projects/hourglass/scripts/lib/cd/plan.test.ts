import { describe, expect, it, vi } from "vitest";
import {
  type CdBranch,
  type CdLiveRun,
  type CdRecord,
  type CycleDeps,
  DEPLOYS_HEADER,
  type DeployOutcome,
  PAIRS,
  type Pair,
  cdLiveLine,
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

  describe("after a rollback", () => {
    const prod = pairFor("production");
    // B was deployed, then `pnpm pipeline rollback` took production from B back to A.
    const rolledBack = rec({ action: "cd-production", branch: "main", sha: B.slice(0, 12), prevSha: A.slice(0, 12), result: "rolledback", time: "2026-12-06T08:00:00.000Z" });
    const history = [rec({ action: "cd-production", branch: "main", sha: B, result: "ok" }), rolledBack];

    it("pins the env: the same tip is not redeployed", () => {
      const d = decide({ pair: prod, tip: B, served: A.slice(0, 12), records: history });
      expect(d.deploy).toBe(false);
      expect(d.reason).toBe(
        "pinned after rollback of bbbbbbbbbbbb to aaaaaaaaaaaa on 2026-12-06T08:00Z: origin/main is still at bbbbbbbbbbbb, which was rolled back; waiting for a new commit or `pnpm run pipeline cd --unpin production`",
      );
      expect(!d.deploy && d.pin?.noticed).toBe(false);
    });

    it("a rollback that couldn't tell what ran pins production whatever the tip, until --unpin (CLK-297)", () => {
      const unknown = parseCdRecords(["2026-12-29T15:20:00.000Z", "rollback", A, "ok", "40", "-", "-", "operator x named the target", "main"].join("\t"));
      for (const tip of [B, C]) {
        const d = decide({ pair: prod, tip, served: A, records: unknown });
        expect(d).toMatchObject({ deploy: false });
        expect(d.reason).toMatch(/^pinned: .*to aaaaaaaaaaaa.*whatever the tip until `pnpm run pipeline cd --unpin production`$/);
        expect(d.reason).not.toContain("did not succeed");
      }
      const unpinned = rec({ action: "cd-production", branch: "main", sha: B, result: "unpinned" });
      expect(decide({ pair: prod, tip: B, served: A, records: [...unknown, unpinned] }).deploy).toBe(true);
    });

    it("--retry does not lift the pin", () => {
      expect(decide({ pair: prod, tip: B, served: A, records: history, retry: true }).deploy).toBe(false);
    });

    it("deploys when the branch moves to a new commit", () => {
      expect(decide({ pair: prod, tip: C, served: A, records: history }).deploy).toBe(true);
    });

    it("keeps an earlier failed commit pinned too", () => {
      const records = [rec({ action: "cd-production", branch: "main", sha: C, result: "failed" }), ...history];
      const d = decide({ pair: prod, tip: C, served: A, records, retry: true });
      expect(d.deploy).toBe(false);
      expect(d.reason).toMatch(/which was a failed deploy;/);
    });

    it("--unpin releases it: the same tip deploys again", () => {
      const records = [...history, rec({ action: "cd-production", branch: "main", sha: B, result: "unpinned", time: "2026-12-06T09:00:00.000Z" })];
      expect(decide({ pair: prod, tip: B, served: A, records })).toEqual({ deploy: true, reason: "serves aaaaaaaaaaaa, origin/main is at bbbbbbbbbbbb" });
    });

    it("--unpin also clears earlier failed attempts", () => {
      const records = [rec({ sha: B, result: "failed" }), rec({ sha: B, result: "unpinned" })];
      expect(decide({ pair: dev, tip: B, served: A, records }).deploy).toBe(true);
    });

    describe("a rollback that failed health or smoke (production left on the target image)", () => {
      // deploys.tsv as CLK-2 writes it: B deployed, then a rollback B → A that swapped app-prod and failed its smoke.
      const tsv = [
        DEPLOYS_HEADER,
        `2026-12-06T07:00:00.000Z\tdeploy\t${B}\tok\t300\t${A.slice(0, 12)}\t-\t-\tmain`,
        `2026-12-06T08:10:00.000Z\trollback\t${A.slice(0, 12)}\tfailed\t30\t${B.slice(0, 12)}\tsmoke\t-\tmain`,
      ].join("\n");
      const records = parseCdRecords(tsv);

      it("does not redeploy the rolled-back tip", () => {
        const d = decide({ pair: prod, tip: B, served: A.slice(0, 12), records });
        expect(d.deploy).toBe(false);
        expect(d.reason).toBe(
          "pinned: `pnpm pipeline rollback` from bbbbbbbbbbbb to aaaaaaaaaaaa did not succeed (failed at smoke) on 2026-12-06T08:10Z; CD stays off production whatever the tip until `pnpm run pipeline cd --unpin production`",
        );
      });

      it("stays pinned on a new tip and with --retry, until --unpin", () => {
        expect(decide({ pair: prod, tip: C, served: A.slice(0, 12), records, retry: true }).deploy).toBe(false);
        const unpinned = [...records, rec({ action: "cd-production", branch: "main", sha: C, result: "unpinned" })];
        expect(decide({ pair: prod, tip: C, served: A.slice(0, 12), records: unpinned }).deploy).toBe(true);
      });

      it("leaves the other environments alone", () => {
        expect(decide({ pair: dev, tip: C, served: A, records }).deploy).toBe(true);
      });
    });

    it("knows it already noticed the pin for this tip", () => {
      const records = [...history, rec({ action: "cd-production", branch: "main", sha: B, result: "pinned", time: "2026-12-06T08:01:00.000Z" })];
      const d = decide({ pair: prod, tip: B, served: A, records });
      expect(!d.deploy && d.pin?.noticed).toBe(true);
    });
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

  it("reads CLK-2's successful rollback rows as production events (sha = rolled back from)", () => {
    const tsv = [DEPLOYS_HEADER, `2026-12-06T08:00:00.000Z\trollback\t${A.slice(0, 12)}\tok\t20\t${B.slice(0, 12)}\t-\t-\tmain`].join("\n");
    expect(parseCdRecords(tsv)).toEqual([
      { time: "2026-12-06T08:00:00.000Z", action: "cd-production", sha: B.slice(0, 12), result: "rolledback", durationS: 20, prevSha: A.slice(0, 12), failedStep: "", note: "pnpm pipeline rollback to aaaaaaaaaaaa", branch: "main" },
    ]);
  });

  it("reads a failed rollback row as rollbackfailed", () => {
    const tsv = `2026-12-06T08:10:00.000Z\trollback\t${A.slice(0, 12)}\tfailed\t30\t${B.slice(0, 12)}\tsmoke\t-\tmain`;
    expect(parseCdRecords(tsv)).toEqual([
      { time: "2026-12-06T08:10:00.000Z", action: "cd-production", sha: B.slice(0, 12), result: "rollbackfailed", durationS: 30, prevSha: A.slice(0, 12), failedStep: "smoke", note: "pnpm pipeline rollback to aaaaaaaaaaaa failed", branch: "main" },
    ]);
  });

  it("round-trips pinned and unpinned rows", () => {
    for (const result of ["pinned", "unpinned"] as const) expect(parseCdRecords(formatCdRecord(rec({ result })))).toEqual([rec({ result })]);
  });

  it("ignores CLK-2's own rows and junk", () => {
    const tsv = [
      DEPLOYS_HEADER,
      `2026-12-05T20:00:00Z\tdeploy\t${A}\tok\t300\t-\t-\t-\tmain`,
      `2026-12-05T20:00:00Z\tcd-staging\t${A}\tok\t1\t-\t-\t-\tdev`,
      `2026-12-05T20:00:00Z\tcd-testing\tnot-a-sha\tok\t1\t-\t-\t-\ttesting`,
      `2026-12-05T20:00:00Z\tcd-testing\t${A}\tskipped\t1\t-\t-\t-\ttesting`,
      formatCdRecord(rec({})),
    ].join("\n");
    expect(parseCdRecords(tsv)).toEqual([rec({})]);
  });
});

/** A scripted world: origin tips, what each port serves, and a deployer that can be told to fail. */
function world(opts: { tips: Partial<Record<CdBranch, string>>; served: Record<number, string | null>; outcome?: (p: Pair) => DeployOutcome; assertHeld?: () => Promise<void> }) {
  const records: CdRecord[] = [];
  const deploys: string[] = [];
  const notes: string[] = [];
  const logs: string[] = [];
  const tipCalls: string[] = [];
  let fetches = 0;
  const deps: CycleDeps = {
    fetch: async () => void fetches++,
    tip: async (b) => (tipCalls.push(b), opts.tips[b] ?? null),
    assertHeld: opts.assertHeld ?? (async () => {}),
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
  return { deps, records, deploys, notes, logs, tipCalls, fetches: () => fetches };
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

  it("records CLK-2's gate refusing a production deploy as that commit's failed attempt", async () => {
    const note = 'refusing to deploy aaaaaaaaaaaa to production: branch "HEAD" is not main';
    const w = world({ tips: { main: B }, served: { 3200: A }, outcome: () => ({ result: "failed", failedStep: "pipeline deploy", note }) });
    await runCycle(w.deps, { only: ["production"] });
    await runCycle(w.deps, { only: ["production"] });
    expect(w.deploys).toEqual(["production@bbbbbbbbbbbb"]);
    expect(w.records[0]).toMatchObject({ action: "cd-production", result: "failed", branch: "main", note });
    expect(w.notes).toHaveLength(1);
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

describe("runCycle with the cd lock lost (CLK-233)", () => {
  const lostError = () => new Error('lock "cd" was lost (connection-closed): the holding connection closed');

  it("T9: asks the lock before a deploy; if it is lost, nothing is deployed, recorded or looked at after it", async () => {
    const w = world({
      tips: { testing: B, dev: C },
      served: { 3100: A, 3000: A },
      assertHeld: async () => {
        throw lostError();
      },
    });
    const entries = await runCycle(w.deps, { only: ["testing", "development"] });
    expect(w.deploys).toEqual([]);
    expect(w.records).toEqual([]);
    expect(w.notes).toEqual([]);
    expect(w.tipCalls).toEqual(["testing"]);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.outcome).toMatchObject({ result: "lost", note: expect.stringContaining("was lost") });
    expect(w.logs.some((l) => /testing .*cd lock lost before deploy; not an attempt/.test(l))).toBe(true);
  });

  it("does not ask the lock when nothing needs a deploy", async () => {
    const asked = vi.fn(async () => {});
    const w = world({ tips: { dev: A }, served: { 3000: A }, assertHeld: asked });
    await runCycle(w.deps, { only: ["development"] });
    expect(asked).not.toHaveBeenCalled();
  });

  it("a deploy that reports the lock lost mid-way is not recorded, not verified, and ends the pass", async () => {
    const w = world({ tips: { testing: B, dev: C }, served: { 3100: A, 3000: A }, outcome: (p) => (p.env === "testing" ? { result: "lost", failedStep: "swap", note: "lost" } : { result: "ok" }) });
    const entries = await runCycle(w.deps, { only: ["testing", "development"] });
    expect(w.deploys).toEqual(["testing@bbbbbbbbbbbb"]);
    expect(w.records).toEqual([]);
    expect(w.notes).toEqual([]);
    expect(entries).toHaveLength(1);
    expect(w.logs.some((l) => /testing .*cd lock lost during deploy at swap; not an attempt, next pass retries/.test(l))).toBe(true);
  });

  it("a lost deploy leaves the tip deployable: the next pass tries it again", async () => {
    let lose = true;
    const w = world({ tips: { dev: B }, served: { 3000: A }, outcome: () => (lose ? { result: "lost" } : { result: "ok" }) });
    await runCycle(w.deps, { only: ["development"] });
    lose = false;
    await runCycle(w.deps, { only: ["development"] });
    expect(w.deploys).toEqual(["development@bbbbbbbbbbbb", "development@bbbbbbbbbbbb"]);
    expect(w.records.map((r) => r.result)).toEqual(["ok"]);
  });
});

describe("runCycle after a rollback", () => {
  const rolledBack = rec({ action: "cd-production", branch: "main", sha: B.slice(0, 12), prevSha: A.slice(0, 12), result: "rolledback" });

  it("records and notifies the pin once, then stays quiet, and never deploys the rolled-back tip", async () => {
    const w = world({ tips: { main: B }, served: { 3200: A.slice(0, 12) } });
    w.records.push(rolledBack);
    for (let i = 0; i < 3; i++) await runCycle(w.deps, { only: ["production"] });
    expect(w.deploys).toEqual([]);
    expect(w.records.filter((r) => r.result === "pinned")).toHaveLength(1);
    expect(w.notes).toHaveLength(1);
    expect(w.notes[0]).toMatch(/^Hourglass CD: production pinned after rollback: pinned after rollback of bbbbbbbbbbbb to aaaaaaaaaaaa/);
  });

  it("resumes on a new main commit", async () => {
    const tips: Partial<Record<CdBranch, string>> = { main: B };
    const w = world({ tips, served: { 3200: A.slice(0, 12) } });
    w.records.push(rolledBack);
    await runCycle(w.deps, { only: ["production"] });
    tips.main = C;
    await runCycle(w.deps, { only: ["production"] });
    expect(w.deploys).toEqual(["production@cccccccccccc"]);
  });
});

describe("runCycle --dry-run", () => {
  it("prints the plan and changes nothing", async () => {
    const w = world({ tips: { main: A, testing: B, dev: C }, served: { 3200: A.slice(0, 12), 3100: A.slice(0, 12), 3000: null } });
    w.records.push(rec({ sha: C, result: "failed", failedStep: "migrate" }));
    const before = w.records.length;
    await runCycle(w.deps, { dryRun: true });
    expect(w.fetches()).toBe(0);
    expect(w.deploys).toEqual([]);
    expect(w.records).toHaveLength(before);
    expect(w.notes).toEqual([]);
    expect(w.logs).toEqual([
      "production  served aaaaaaaaaaaa  tip aaaaaaaaaaaa  skip    up to date at aaaaaaaaaaaa",
      "testing     served aaaaaaaaaaaa  tip bbbbbbbbbbbb  DEPLOY  serves aaaaaaaaaaaa, origin/testing is at bbbbbbbbbbbb",
      expect.stringMatching(/^development served down {10}tip cccccccccccc  skip    cccccccccccc failed at migrate on .*; waiting for a new commit or a manual deploy$/),
    ]);
  });
});

describe("statusLine", () => {
  it("says up to date, behind, down or different", () => {
    expect(statusLine({ pair: dev, tip: A, served: A.slice(0, 12), behind: 0 })).toMatch(/development\s+dev\s+tip aaaaaaaaaaaa\s+deployed aaaaaaaaaaaa\s+up to date$/);
    expect(statusLine({ pair: dev, tip: B, served: A, behind: 3, last: rec({}) })).toMatch(/BEHIND by 3 commits · last cd ok aaaaaaaaaaaa 2026-12-05 23:00Z$/);
    expect(statusLine({ pair: dev, tip: B, served: null, behind: null })).toMatch(/deployed -\s+DOWN$/);
    expect(statusLine({ pair: dev, tip: B, served: A, behind: null })).toMatch(/DIFFERENT: serves a commit not on origin\/dev$/);
  });

  it("shows a pinned env", () => {
    const rollback = rec({ action: "cd-production", branch: "main", sha: B.slice(0, 12), prevSha: A.slice(0, 12), result: "rolledback", time: "2026-12-06T08:00:00.000Z" });
    expect(statusLine({ pair: pairFor("production"), tip: B, served: A.slice(0, 12), behind: 1, pin: { rollback, reason: "", noticed: true } })).toMatch(
      /BEHIND by 1 commit · PINNED after rollback bbbbbbbbbbbb → aaaaaaaaaaaa \(2026-12-06 08:00Z\); --unpin production to release$/,
    );
  });
});

describe("cdLiveLine", () => {
  const run: CdLiveRun = { pid: 123, host: "h", mode: "loop", targets: ["development"], startedAt: "2026-12-10T03:00:00.000Z" };

  it("says none live for no run, and for a run whose pid is dead", () => {
    expect(cdLiveLine(null, true)).toBe("cd: none live");
    expect(cdLiveLine(run, false)).toBe("cd: none live");
  });

  it("names the mode, pid, start and targets of a live run", () => {
    expect(cdLiveLine(run, true)).toBe("cd: loop pid 123 since 2026-12-10T03:00:00.000Z → development");
    expect(cdLiveLine({ ...run, mode: "once", targets: ["production", "testing", "development"] }, true)).toBe(
      "cd: once pid 123 since 2026-12-10T03:00:00.000Z → production, testing, development",
    );
  });
});
