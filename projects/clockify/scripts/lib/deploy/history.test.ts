import { describe, expect, it } from "vitest";
import {
  type DeployRecord,
  DEPLOYS_HEADER,
  REHEARSAL_NAME,
  backupName,
  backupsToPrune,
  busyMessage,
  dataLossProblems,
  formatRecord,
  parseRecords,
  rehearsalDbName,
  rollbackTarget,
} from "./history";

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
});

describe("deploys.tsv", () => {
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

  it("is null with no older deploy, or when the running commit isn't in the log", () => {
    expect(rollbackTarget([rec("deploy", A, "ok")], A)).toBeNull();
    expect(rollbackTarget([rec("deploy", A, "ok"), rec("deploy", B, "ok")], C)).toBeNull();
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
    expect(busyMessage({ pid: 4242, startedAt: "2026-12-05T23:00:00.000Z", command: "deploy" })).toMatch(
      /^deploy in progress by 4242 since 2026-12-05T23:00:00.000Z/,
    );
  });

  it("flags lost tables and rows, allows new tables and growth", () => {
    expect(dataLossProblems({ a: 3, b: 5 }, { a: 4, b: 5, c: 0 })).toEqual([]);
    expect(dataLossProblems({ a: 3, b: 5 }, { a: 2 })).toEqual(["table a lost rows (3 → 2)", "table b disappeared"]);
  });
});
