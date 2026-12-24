import { describe, expect, it } from "vitest";
import {
  DEPLOY_TEST_HOOKS,
  type DeployRecord,
  DEPLOYS_HEADER,
  REHEARSAL_NAME,
  backupName,
  backupsToPrune,
  busyMessage,
  countMismatches,
  dataLossProblems,
  formatRecord,
  lastServed,
  parseRecords,
  deployBlockedReason,
  testHookRefusal,
  testHooksSet,
  deployedBy,
  rehearsalDbName,
  rollbackTarget,
  sameCommit,
} from "./history";

describe("deploy gate (ticket → dev → testing → main)", () => {
  const sha = "d".repeat(40);
  const prod = { target: "production" as const, branch: "main", dirty: false, sha, originTip: sha };
  const test = { ...prod, target: "testing" as const, branch: "testing" };

  it("takes a clean HEAD that is exactly the origin tip of the env's branch, on the branch or detached", () => {
    expect(deployBlockedReason(prod)).toBeNull();
    expect(deployBlockedReason(test)).toBeNull();
    expect(deployBlockedReason({ ...prod, branch: "HEAD" })).toBeNull();
    expect(deployBlockedReason({ ...test, branch: "HEAD" })).toBeNull();
  });

  it("refuses a detached HEAD that isn't the origin tip", () => {
    expect(deployBlockedReason({ ...prod, branch: "HEAD", sha: "e".repeat(40) })).toMatch(/not the tip of origin\/main/);
    expect(deployBlockedReason({ ...test, branch: "HEAD", sha: "e".repeat(40) })).toMatch(/not the tip of origin\/testing/);
  });

  it("refuses a dirty tree, on the branch or detached", () => {
    expect(deployBlockedReason({ ...prod, dirty: true })).toMatch(/uncommitted/);
    expect(deployBlockedReason({ ...test, branch: "HEAD", dirty: true })).toMatch(/uncommitted/);
  });

  it("refuses an unpushed commit: the branch is ahead of its origin tip", () => {
    expect(deployBlockedReason({ ...prod, originTip: "e".repeat(40) })).toMatch(/not the tip of origin\/main.*push it/);
    expect(deployBlockedReason({ ...test, originTip: "e".repeat(40) })).toMatch(/not the tip of origin\/testing/);
  });

  it("refuses other branches, even at the right commit, and an unknown origin tip", () => {
    expect(deployBlockedReason({ ...prod, branch: "t/CLK-2-deploy-pipeline" })).toMatch(/is not main/);
    expect(deployBlockedReason({ ...prod, branch: "testing" })).toMatch(/"testing" is not main/);
    expect(deployBlockedReason({ ...test, branch: "main" })).toMatch(/"main" is not testing/);
    expect(deployBlockedReason({ ...test, branch: "dev" })).toMatch(/"dev" is not testing/);
    expect(deployBlockedReason({ ...prod, originTip: "" })).toMatch(/unknown/);
  });
});

describe("deployedBy (pnpm pipeline status)", () => {
  const at = (r: DeployRecord, branch: string, time: string) => ({ ...r, branch, time });
  const log = [
    at(rec("deploy", A, "ok"), "main", "2026-12-05T10:00:00Z"),
    at(rec("test-deploy", B, "ok"), "testing", "2026-12-05T11:00:00Z"),
    at(rec("test-deploy", C, "failed"), "testing", "2026-12-05T12:00:00Z"),
  ];

  it("names the successful deploy that put the running commit on each env", () => {
    expect(deployedBy(log, "production", A.slice(0, 12))?.branch).toBe("main");
    expect(deployedBy(log, "testing", A.slice(0, 12))?.branch).toBe("main"); // a production deploy goes through testing
    expect(deployedBy(log, "testing", B.slice(0, 12))?.branch).toBe("testing");
  });

  it("ignores failed runs and testing-only deploys for production", () => {
    expect(deployedBy(log, "testing", C)).toBeNull();
    expect(deployedBy(log, "production", B)).toBeNull();
  });
});

describe("countMismatches", () => {
  it("is empty only when every table has the same count on both sides", () => {
    expect(countMismatches({ "public.a": 3, "public.b": 0 }, { "public.a": 3, "public.b": 0 })).toEqual([]);
    expect(countMismatches({ "public.a": 3 }, { "public.a": 2, "public.c": 1 })).toEqual([
      "public.a: production 3, restored 2",
      "public.c: production missing, restored 1",
    ]);
  });
});

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);

const rec = (action: DeployRecord["action"], sha: string, result: DeployRecord["result"], prevSha = ""): DeployRecord => ({
  time: "2026-12-05T23:00:00Z",
  action,
  sha,
  result,
  durationS: 1,
  prevSha,
  failedStep: "",
  note: "",
  branch: "",
});

describe("deploys.tsv", () => {
  it("round-trips the branch column and still reads rows written before it existed", () => {
    const r = { ...rec("test-deploy", B, "ok"), branch: "testing" };
    expect(parseRecords(`${DEPLOYS_HEADER}\n${formatRecord(r)}\n`)).toEqual([r]);
    const old = ["2026-12-05T23:00:00Z", "deploy", A, "ok", "3", "-", "-", "-"].join("\t");
    expect(parseRecords(old)[0]?.branch).toBe("");
  });

  it("round-trips records and skips the header, blanks and junk", () => {
    const r = { ...rec("deploy", A, "failed", B), failedStep: "test", note: "smoke\tfailed\non :3100" };
    const tsv = [DEPLOYS_HEADER, formatRecord(r), "", "garbage line"].join("\n");
    expect(parseRecords(tsv)).toEqual([{ ...r, note: "smoke failed on :3100" }]);
  });
});

describe("rollbackTarget", () => {
  it("returns the previous successful deploy, ignoring failed ones", () => {
    const log = [rec("deploy", A, "ok"), rec("deploy", C, "failed", A), rec("deploy", B, "ok", A)];
    expect(rollbackTarget(log, B.slice(0, 12))).toBe(A);
  });

  it("walks back on a second rollback instead of flipping forth", () => {
    const log = [rec("deploy", A, "ok"), rec("deploy", B, "ok", A), rec("deploy", C, "ok", B), rec("rollback", B, "ok", C)];
    expect(rollbackTarget(log, B)).toBe(A);
  });

  it("skips a commit that was rolled back away from", () => {
    const log = [rec("deploy", A, "ok"), rec("deploy", B, "ok", A), rec("rollback", A, "ok", B), rec("deploy", C, "ok", A)];
    expect(rollbackTarget(log, C)).toBe(A);
  });

  it("ignores testing-only deploys and skips commits that aren't eligible (not on origin/main)", () => {
    const log = [rec("deploy", A, "ok"), rec("deploy", B, "ok", A), rec("test-deploy", C, "ok", B), rec("deploy", C, "ok", B)];
    expect(rollbackTarget(log, C)).toBe(B);
    expect(rollbackTarget(log, C, (sha) => sha !== B)).toBe(A);
    expect(parseRecords(formatRecord(rec("test-deploy", C, "ok")))).toHaveLength(1);
  });

  it("returns the replaced image when production was left on a deploy that failed mid-swap", () => {
    const log = [rec("deploy", A, "ok"), rec("deploy", B, "ok", A), rec("deploy", C, "failed", B.slice(0, 12))];
    expect(rollbackTarget(log, C.slice(0, 12))).toBe(B.slice(0, 12));
    // the replaced image is not eligible (not on origin/main): fall back to the newest eligible successful deploy
    expect(rollbackTarget(log, C.slice(0, 12), (sha) => !sameCommit(sha, B))).toBe(A);
  });

  it("is null with no older deploy, or when the running commit isn't in the log", () => {
    expect(rollbackTarget([rec("deploy", A, "ok")], A)).toBeNull();
    expect(rollbackTarget([rec("deploy", A, "ok"), rec("deploy", B, "ok")], C)).toBeNull();
  });
});

describe("lastServed", () => {
  it("is the newest good deploy or rollback, whatever failed or went to testing after it", () => {
    const log = [rec("deploy", A, "ok"), rec("deploy", B, "ok", A), rec("rollback", A, "ok", B), rec("deploy", C, "failed", A), rec("test-deploy", C, "ok"), rec("rollback", B, "failed", A)];
    expect(lastServed(log)).toBe(log[2]);
    expect(lastServed(log.slice(0, 2))).toBe(log[1]);
    expect(lastServed([rec("deploy", A, "failed")])).toBeNull();
  });
});

describe("backups", () => {
  it("names backups by UTC time and sha, so names sort by time", () => {
    expect(backupName(new Date("2026-12-05T23:04:05.678Z"), A)).toBe(`prod-20261205T230405Z-${A.slice(0, 12)}.dump`);
  });

  it("keeps the newest 10 and never touches other files", () => {
    const names = Array.from({ length: 12 }, (_, i) => backupName(new Date(Date.UTC(2026, 11, 5, 10, i)), A));
    const pruned = backupsToPrune([...names, "notes.txt", "prod-manual.dump"].reverse());
    expect(pruned).toEqual(names.slice(0, 2));
  });
});

describe("rehearsal database names", () => {
  it("are unique per run and match the sweep pattern", () => {
    const a = rehearsalDbName(A, 1_765_000_000_000);
    const b = rehearsalDbName(A, 1_765_000_000_000);
    expect(a).not.toBe(b);
    expect(a).toMatch(REHEARSAL_NAME);
    expect(a.length).toBeLessThanOrEqual(63); // Postgres identifier limit
  });
});

describe("guards", () => {
  it("formats the refusal for a concurrent deploy", () => {
    const holder = { backendPid: 77, applicationName: "hglock deploy pid=4242@mac", since: "2026-12-05T23:00:00.000Z" };
    expect(busyMessage(holder)).toBe("deploy in progress by 4242 on mac since 2026-12-05T23:00:00.000Z; nothing was changed");
    expect(busyMessage({ ...holder, applicationName: "psql" })).toMatch(/^deploy in progress by backend 77 since /);
    expect(busyMessage(null)).toMatch(/^deploy in progress by another process/);
  });

  it("flags lost tables and rows, allows new tables and growth", () => {
    expect(dataLossProblems({ a: 3, b: 5 }, { a: 4, b: 5, c: 0 })).toEqual([]);
    expect(dataLossProblems({ a: 3, b: 5 }, { a: 2 })).toEqual(["table a lost rows (3 → 2)", "table b disappeared"]);
  });
});

describe("test hooks gate (checked before the deploy lock)", () => {
  const sample: Record<string, string> = {
    HOURGLASS_DEPLOY_FAIL_AT: "test",
    HOURGLASS_DEPLOY_SLOW_PHASE: "swap",
    HOURGLASS_DEPLOY_SLOW_S: "5",
    HOURGLASS_DEPLOY_BREAK_SMOKE: "1",
    HOURGLASS_DEPLOY_BREAK_REGRESSION: "1",
    HOURGLASS_DEPLOY_REGRESSION_SPEC: "tests/e2e/health.spec.ts",
  };
  for (const hook of DEPLOY_TEST_HOOKS) {
    const hooks = testHooksSet({ [hook]: sample[hook] });
    it(`${hook}: refused for production, with or without --allow-branch`, () => {
      expect(hooks).toEqual([hook]);
      for (const allow of [false, true]) expect(testHookRefusal(hooks, "production", allow)).toMatch(/refused for production/);
    });
    it(`${hook}: refused for testing without --allow-branch`, () => {
      expect(testHookRefusal(hooks, "testing", false)).toMatch(/only with --allow-branch/);
    });
    it(`${hook}: accepted for testing with --allow-branch`, () => {
      expect(testHookRefusal(hooks, "testing", true)).toBeNull();
    });
  }
  it("no hooks: every env and mode may run", () => {
    const none = testHooksSet({ PATH: "/bin", HOURGLASS_DEPLOY: "1", HOURGLASS_DEPLOY_SLOW_PHASE: "" });
    expect(none).toEqual([]);
    for (const target of ["production", "testing"] as const)
      for (const allow of [false, true]) expect(testHookRefusal(none, target, allow)).toBeNull();
  });
  it("an unknown HOURGLASS_DEPLOY_* variable counts as a hook, and the refusal names every hook set", () => {
    const hooks = testHooksSet({ HOURGLASS_DEPLOY_NEW_THING: "x", HOURGLASS_DEPLOY_BREAK_SMOKE: "1" });
    expect(hooks).toEqual(["HOURGLASS_DEPLOY_BREAK_SMOKE", "HOURGLASS_DEPLOY_NEW_THING"]);
    expect(testHookRefusal(hooks, "production", true)).toBe(
      "test hooks are refused for production (HOURGLASS_DEPLOY_BREAK_SMOKE, HOURGLASS_DEPLOY_NEW_THING): unset them",
    );
  });
});
