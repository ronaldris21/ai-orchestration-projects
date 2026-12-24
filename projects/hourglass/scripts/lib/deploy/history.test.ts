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
  namedNote,
  parseRecords,
  deployBlockedReason,
  testHookRefusal,
  testHooksSet,
  deployedBy,
  rehearsalDbName,
  rollbackChoice,
  rollbackEndedAt,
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
    expect(rollbackTarget(log, C.slice(0, 12))).toBe(B);
    // the replaced image is not eligible (not on origin/main): fall back to the newest eligible successful deploy
    expect(rollbackTarget(log, C.slice(0, 12), (sha) => !sameCommit(sha, B))).toBe(A);
  });

  it("is null with no older deploy, or when the running commit isn't in the log", () => {
    expect(rollbackTarget([rec("deploy", A, "ok")], A)).toBeNull();
    expect(rollbackTarget([rec("deploy", A, "ok"), rec("deploy", B, "ok")], C)).toBeNull();
  });

  it("a rollback that restarted the running commit doesn't hide that commit from later rollbacks (CLK-297)", () => {
    const log = [rec("deploy", A, "ok"), rec("rollback", A, "ok", A.slice(0, 12)), rec("deploy", B, "ok", A)];
    expect(rollbackTarget(log, B)).toBe(A);
  });

  it("a deploy that stopped at preflight changes nothing", () => {
    const log = [rec("deploy", A, "ok"), rec("deploy", B, "ok", A), { ...rec("deploy", C, "failed"), failedStep: "preflight" }];
    expect(rollbackTarget(log, B)).toBe(A);
  });
});

describe("rollbackTarget after a rollback to a named version (CLK-297)", () => {
  const D = "d".repeat(40);
  const base = [rec("deploy", A, "ok"), rec("deploy", B, "ok", A), rec("deploy", C, "ok", B)];

  it("goes to what the running deploy replaced, even if that was rolled back once and then named again", () => {
    const log = [...base, rec("rollback", B, "ok", C.slice(0, 12)), rec("rollback", C, "ok", B.slice(0, 12)), rec("deploy", D, "ok", C.slice(0, 12))];
    expect(rollbackTarget(log, D)).toBe(C);
  });

  it("doesn't go to a version that the named rollback skipped", () => {
    const log = [...base, rec("rollback", A, "ok", C.slice(0, 12)), rec("deploy", D, "ok", A.slice(0, 12))];
    expect(rollbackTarget(log, D)).toBe(A);
  });

  it("the same after the running commit was deployed again, which records itself as the replaced one", () => {
    const log = [...base, rec("rollback", A, "ok", C.slice(0, 12)), rec("deploy", D, "ok", A.slice(0, 12)), rec("deploy", D, "ok", D.slice(0, 12))];
    expect(rollbackTarget(log, D)).toBe(A);
  });

  it.each([["at a later step, which records itself as the replaced one", D.slice(0, 12)], ["at preflight, which records no replaced one", ""]])("the same when the running commit's deploy failed and its retry failed %s", (_, retryPrev) => {
    const log = [...base, rec("rollback", A, "ok", C.slice(0, 12)), rec("deploy", D, "failed", A.slice(0, 12)), rec("deploy", D, "failed", retryPrev)];
    expect(rollbackTarget(log, D)).toBe(A);
  });

  it("never goes to a replaced commit whose own deploy failed, also when the running commit's deploy failed", () => {
    const log = [rec("deploy", A, "ok"), rec("deploy", B, "failed", A), rec("deploy", C, "failed", B.slice(0, 12))];
    expect(rollbackTarget(log, C)).toBe(A);
  });

  it("works when the log only has a redeploy of the running commit", () => {
    expect(rollbackTarget([rec("deploy", A, "ok"), rec("deploy", D, "ok", D)], D)).toBe(A);
    expect(rollbackTarget([rec("deploy", D, "ok", D)], D)).toBeNull();
  });

  it("goes to what a failed redeploy of the running commit replaced, when that left it running", () => {
    const redeploy = { ...rec("deploy", D, "failed", A.slice(0, 12)), failedStep: "prod" };
    const log = [rec("deploy", A, "ok"), rec("deploy", B, "ok", A), rec("deploy", D, "ok", B), rec("rollback", B, "ok", D), rec("rollback", A, "ok", B), redeploy];
    expect(rollbackTarget(log, D)).toBe(A);
  });

  it("never goes to a replaced commit whose own deploy failed", () => {
    const log = [rec("deploy", A, "ok"), rec("deploy", B, "failed", A), rec("deploy", C, "ok", B.slice(0, 12))];
    expect(rollbackTarget(log, C)).toBe(A);
  });

  it("finds nothing, rather than guess, when every older version was rolled back away from", () => {
    const log = [...base, rec("rollback", B, "ok", C), rec("rollback", A, "ok", B), rec("rollback", C, "ok", A)];
    expect(rollbackTarget(log, C)).toBeNull();
  });
});

describe("rollbackChoice (CLK-297)", () => {
  // Production's real history: 30d2dd7, e3083a6, 4a3e4df.
  const OLD = "30d2dd7ec22172b22758b57b36fde1502425a053";
  const MID = "e3083a6e6ffcb2f2485fb5f5f36af8dcf0c23630";
  const NOW = "4a3e4dfab2b972197c6d83fc1e372c7ac2c378d2";
  const NEW = "f".repeat(40);
  const at = (r: DeployRecord, time: string, failedStep = ""): DeployRecord => ({ ...r, time, failedStep });
  const good = [
    at(rec("deploy", OLD, "ok"), "2026-12-06T10:03:49.756Z"),
    at(rec("deploy", MID, "ok", OLD), "2026-12-06T13:16:14.504Z"),
    at(rec("deploy", NOW, "failed", MID), "2026-12-06T17:18:26.954Z", "build"),
    at(rec("deploy", NOW, "ok", MID), "2026-12-06T17:56:21.843Z"),
  ];
  const failedSwap = at(rec("deploy", NEW, "failed", NOW.slice(0, 12)), "2026-12-29T15:10:00.000Z", "prod");
  const afterFailedSwap = [...good, failedSwap];
  const running = (sha: string) => ({ current: sha.slice(0, 12), reason: "" });
  const unknown = (reason: string) => ({ current: "", reason });
  const all = () => true;
  const COMMAND = "pnpm run pipeline rollback --env production --to 4a3e4dfab2b9";

  describe("plain", () => {
    it("goes to the previous good deploy", () => {
      expect(rollbackChoice(good, running(NOW), undefined, all)).toMatchObject({ target: MID });
    });

    it.each([
      ["the swap was put back, or never finished", afterFailedSwap],
      ["and a retry then stopped at preflight", [...afterFailedSwap, at(rec("deploy", NEW, "failed"), "2026-12-29T15:20:00.000Z", "preflight")]],
      ["and a rollback then failed", [...afterFailedSwap, at(rec("rollback", MID, "failed", NOW), "2026-12-29T15:20:00.000Z", "swap")]],
      ["and testing got a deploy", [...afterFailedSwap, at(rec("test-deploy", A, "ok"), "2026-12-29T15:20:00.000Z")]],
    ])("refuses after a failed production swap: %s", (_what, log) => {
      expect(rollbackChoice(log, running(NOW), undefined, all)).toEqual({
        refuse: `production is already on, or was being put back to, 4a3e4dfab2b9. To restart it: ${COMMAND}`,
      });
    });

    it.each(["swap", "smoke"])("refuses when a rollback failed at %s and left production on its target: again would be one too far", (step) => {
      const log = [...good, at(rec("rollback", MID, "failed", NOW.slice(0, 12)), "2026-12-29T15:20:00.000Z", step)];
      expect(rollbackChoice(log, running(MID), undefined, all)).toEqual({ refuse: expect.stringMatching(/^production is already on, .* e3083a6e6ffc\. .*--to e3083a6e6ffc$/) });
      // Stopped and put back on the version it was leaving: the same command still works.
      expect(rollbackChoice(log, running(NOW), undefined, all)).toMatchObject({ target: MID });
      // Unreadable: the suggestion is where the rollback was going, not the version it was leaving.
      expect(rollbackChoice(log, unknown("docker hung"), undefined, all)).toEqual({ refuse: expect.stringMatching(/--to e3083a6e6ffc$/) });
    });

    it.each([rollbackEndedAt("swap", false, false), rollbackEndedAt("swap", true, true), rollbackEndedAt("smoke", true, true)])("a rollback that ended at %s left production where it was, so the suggestion stays the last served commit", (step) => {
      const log = [...good, at(rec("rollback", MID, "failed", NOW.slice(0, 12)), "2026-12-29T15:20:00.000Z", step)];
      expect(rollbackChoice(log, unknown("docker hung"), undefined, all)).toEqual({ refuse: expect.stringMatching(/--to 4a3e4dfab2b9$/) });
    });

    it.each([rollbackEndedAt("swap", true, false), rollbackEndedAt("smoke", true, false)])("a rollback that ended at %s and was not put back left production on its target, so the suggestion is that target", (step) => {
      const log = [...good, at(rec("rollback", MID, "failed", NOW.slice(0, 12)), "2026-12-29T15:20:00.000Z", step)];
      expect(rollbackChoice(log, unknown("docker hung"), undefined, all)).toEqual({ refuse: expect.stringMatching(new RegExp(`--to ${MID.slice(0, 12)}$`)) });
    });

    it("suggests no command that --to would refuse: the running commit's own deploy failed", () => {
      const stuck = at(rec("deploy", NEW, "failed", NOW), "2026-12-29T15:10:00.000Z", "prod");
      const log = [...good, stuck, at(rec("deploy", A, "failed", NEW.slice(0, 12)), "2026-12-29T15:20:00.000Z", "prod")];
      expect(rollbackChoice(log, running(NEW), undefined, all)).toEqual({ refuse: "production is already on, or was being put back to, ffffffffffff." });
    });

    it("a failed redeploy of the running commit doesn't block a rollback away from it", () => {
      const log = [...good, at(rec("deploy", NOW, "failed", NOW.slice(0, 12)), "2026-12-29T15:10:00.000Z", "prod")];
      expect(rollbackChoice(log, running(NOW), undefined, all)).toMatchObject({ target: MID });
    });

    it("still goes back when the failed deploy's own commit is what runs", () => {
      expect(rollbackChoice(afterFailedSwap, running(NEW), undefined, all)).toMatchObject({ target: NOW });
    });

    it.each([["went through", "ok", ""], ["failed its smoke", "failed", "smoke"]] as const)("refuses, and never picks an older version, after two --to when the first one %s: away from the new version, then back to it", (_what, result, step) => {
      const log = [
        ...good,
        at(rec("deploy", NEW, "ok", NOW.slice(0, 12)), "2026-12-29T15:10:00.000Z"),
        at(rec("rollback", NOW, result, NEW.slice(0, 12)), "2026-12-29T15:20:00.000Z", step),
        at(rec("rollback", NEW, "ok", NOW.slice(0, 12)), "2026-12-29T15:30:00.000Z"),
      ];
      expect(rollbackChoice(log, running(NEW), undefined, all)).toEqual({ refuse: expect.stringMatching(/^no version is certain to be the right one before ffffffffffff\. .*\n.*--to 4a3e4dfab2b9\n/) });
    });

    it("at the oldest version, it never offers the newer ones that production was rolled back from", () => {
      const log = [...good, rec("rollback", MID, "ok", NOW.slice(0, 12)), rec("rollback", OLD, "ok", MID.slice(0, 12))];
      expect(rollbackChoice(log, running(OLD), undefined, all)).toEqual({ refuse: expect.stringMatching(/^nothing to roll back to.*--to <sha12>$/) });
    });

    describe("after a --to", () => {
      const named = (sha: string, prev: string, time = "2026-12-29T15:20:00.000Z") => {
        const row = { ...at(rec("rollback", sha, "ok", prev), time), note: namedNote("ris", prev || "no app-prod container") };
        return parseRecords(formatRecord(row))[0]!; // as deploys.tsv gives it back
      };
      const line = (sha: string, day: string) => `\n  deployed ${day} UTC: pnpm run pipeline rollback --env production --to ${sha.slice(0, 12)}`;
      const older = line(MID, "2026-12-06 13:16") + line(OLD, "2026-12-06 10:03");
      const refusal = (list: string) => ({ refuse: `a --to moved production since its last good deploy, so a plain rollback could pick the wrong version. Nothing was changed. A person names the version, in a terminal:${list}` });

      it.each([["the broken version", NEW.slice(0, 12)], ["nothing readable", ""]])("runbook D3: refuses when it replaced %s, with the line to type for each version", (_what, prev) => {
        expect(rollbackChoice([...afterFailedSwap, named(NOW, prev)], running(NOW), undefined, all)).toEqual(refusal(older));
      });

      it("names every version, also the oldest of many", () => {
        const more = [1, 2, 3].map((n) => at(rec("deploy", String(n).repeat(40), "ok"), `2026-12-1${n}T10:00:00.000Z`));
        const choice = rollbackChoice([...good, ...more, named(MID, "")], running(MID), undefined, all);
        for (const sha of [OLD, NOW, ...more.map((r) => r.sha)]) expect(choice).toEqual({ refuse: expect.stringContaining(`--to ${sha.slice(0, 12)}`) });
      });

      it("offers only what --to accepts", () => {
        expect(rollbackChoice([...afterFailedSwap, named(NOW, "")], running(NOW), undefined, (sha) => sha !== MID)).toEqual(refusal(line(OLD, "2026-12-06 10:03")));
      });

      it.each([
        ["a deploy that failed before its swap", at(rec("deploy", NEW, "failed", NOW.slice(0, 12)), "2026-12-29T15:40:00.000Z", "backup")],
        ["a testing deploy", at(rec("test-deploy", NEW, "ok"), "2026-12-29T15:40:00.000Z")],
      ])("still refuses after %s", (_what, later) => {
        expect(rollbackChoice([...afterFailedSwap, named(NOW, ""), later], running(NOW), undefined, all)).toEqual(refusal(older));
      });

      const swapFailed = at(rec("deploy", NEW, "failed", NOW.slice(0, 12)), "2026-12-29T15:40:00.000Z", "prod");
      it("after a later failed swap that was put back, it says that production is already on that version, not to go further back", () => {
        expect(rollbackChoice([...afterFailedSwap, named(NOW, ""), swapFailed], running(NOW), undefined, all)).toEqual({ refuse: `production is already on, or was being put back to, 4a3e4dfab2b9. To restart it: ${COMMAND}` });
      });

      it("after a later failed swap that was not put back, the replaced version comes first", () => {
        expect(rollbackChoice([...afterFailedSwap, named(NOW, ""), swapFailed], running(NEW), undefined, all)).toEqual(refusal(line(NOW, "2026-12-06 17:56") + older));
      });

      it("a plain rollback works as before once a normal deploy went through", () => {
        const log = [...afterFailedSwap, named(NOW, ""), at(rec("deploy", NEW, "ok", NOW.slice(0, 12)), "2026-12-29T16:00:00.000Z")];
        expect(rollbackChoice(log, running(NEW), undefined, all)).toMatchObject({ target: NOW });
      });

      it("a second --to still goes through", () => {
        expect(rollbackChoice([...afterFailedSwap, named(NOW, "")], running(NOW), MID.slice(0, 12), all)).toMatchObject({ target: MID });
      });

      it("a plain rollback after a plain one still goes one further back", () => {
        expect(rollbackChoice([...good, at(rec("rollback", MID, "ok", NOW.slice(0, 12)), "2026-12-29T15:20:00.000Z")], running(MID), undefined, all)).toMatchObject({ target: OLD });
      });
    });

    it("works again once a later deploy went through", () => {
      expect(rollbackChoice([...afterFailedSwap, rec("deploy", NEW, "ok", NOW)], running(NEW), undefined, all)).toMatchObject({ target: NOW });
    });

    it.each([
      ["the read failed", unknown("docker ps exited with 1: gone"), /^cannot tell what production runs: docker ps exited with 1: gone\./],
      ["there is no container", unknown("no app-prod container"), /^cannot tell what production runs: no app-prod container\./],
    ])("refuses when %s, and names the command for a person", (_what, read, reason) => {
      const choice = rollbackChoice(good, read, undefined, all);
      expect(choice).toEqual({ refuse: expect.stringMatching(reason) });
      expect(choice).toEqual({ refuse: expect.stringContaining(COMMAND) });
    });

    it("names no command when nothing was ever deployed", () => {
      expect(rollbackChoice([], unknown("no app-prod container"), undefined, all)).toEqual({ refuse: expect.not.stringContaining("--to") });
    });

    it("says when there is nothing older", () => {
      expect(rollbackChoice(good.slice(0, 1), running(OLD), undefined, all)).toEqual({ refuse: expect.stringMatching(/^nothing to roll back to.*--to <sha12>$/) });
    });
  });

  describe("--to", () => {
    const LIST = [
      "It would accept:",
      "  4a3e4dfab2b9  deployed 2026-12-06 17:56 UTC",
      "  e3083a6e6ffc  deployed 2026-12-06 13:16 UTC",
      "  30d2dd7ec221  deployed 2026-12-06 10:03 UTC",
    ].join("\n");

    it("a commit production never ran: refused with the last three it would take (runbook step A3, word for word)", () => {
      const older = at(rec("deploy", A, "ok"), "2026-12-05T10:00:00.000Z");
      expect(rollbackChoice([older, ...good, at(rec("rollback", MID, "ok", NOW), "2026-12-07T10:00:00.000Z")], running(NOW), "000000000000", all)).toEqual({
        refuse: `production never ran 000000000000. Nothing was changed.\n${LIST}`,
      });
    });

    it("a commit whose only deploy failed is refused too", () => {
      expect(rollbackChoice(afterFailedSwap, running(NOW), NEW, all)).toEqual({ refuse: expect.stringMatching(/^production never ran f{12}\./) });
    });

    it("a commit that can't be used (not on origin/main, or no image) is refused, and isn't in the list", () => {
      const choice = rollbackChoice(good, running(NOW), MID.slice(0, 12), (sha) => sha !== MID);
      expect(choice).toEqual({ refuse: expect.stringMatching(/^e3083a6e6ffc is not on origin\/main, or docker lists no image of it\. Nothing was changed\./) });
      expect(choice).toEqual({ refuse: expect.not.stringContaining("e3083a6e6ffc  deployed") });
    });

    it("with nothing to accept there is no list", () => {
      expect(rollbackChoice([], running(NOW), "000000000000", all)).toEqual({ refuse: "production never ran 000000000000. Nothing was changed." });
    });

    it.each([
      ["an unreadable container", unknown("docker hung")],
      ["no container", unknown("no app-prod container")],
      ["the same commit running, which restarts it", running(NOW)],
    ])("takes a good deploy with %s", (_what, read) => {
      expect(rollbackChoice(afterFailedSwap, read, NOW.slice(0, 12), all)).toEqual({ target: NOW, deployedAt: "2026-12-06T17:56:21.843Z", tested: true });
    });

    it("`tested`: the running commit, the last served one and the one the newest swap replaced; nothing older", () => {
      const tested = (log: DeployRecord[], now: string, to: string) => rollbackChoice(log, running(now), to, all);
      expect(tested(good, NOW, MID)).toMatchObject({ tested: true });
      expect(tested(good, NOW, OLD)).toMatchObject({ tested: false });
      expect(tested(afterFailedSwap, NEW, NOW)).toMatchObject({ tested: true });
      expect(tested(afterFailedSwap, NOW, MID)).toMatchObject({ tested: false });
    });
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
