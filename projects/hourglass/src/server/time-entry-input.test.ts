import { describe, expect, it } from "vitest";
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_ENTRY_SECONDS,
  createEntryInput,
  instant,
  listEntriesInput,
  entryInstant,
  rangeProblem,
  restoreSnapshot,
  runningProblem,
  startTimerInput,
  updateEntryPatch,
} from "./time-entry-input";

const start = "2026-12-05T09:00:00+01:00";
const end = "2026-12-05T10:30:00+01:00";

function messages(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues.map((i) => i.message) ?? [];
}

describe("instant", () => {
  it("accepts ISO strings with Z or a numeric offset and normalizes to UTC whole seconds", () => {
    expect(instant.parse("2026-12-05T08:00:00Z").toISOString()).toBe("2026-12-05T08:00:00.000Z");
    expect(instant.parse("2026-12-05T09:00:00+01:00").toISOString()).toBe("2026-12-05T08:00:00.000Z");
    expect(instant.parse("2026-12-05T08:00:00.999Z").toISOString()).toBe("2026-12-05T08:00:00.000Z");
    expect(instant.parse(new Date("2026-12-05T08:00:00.400Z")).toISOString()).toBe("2026-12-05T08:00:00.000Z");
  });

  it("rejects a timestamp without an offset, a bare date and garbage", () => {
    for (const bad of ["2026-12-05T09:00:00", "2026-12-05", "yesterday", "", new Date("nope")]) {
      expect(instant.safeParse(bad).success, String(bad)).toBe(false);
    }
  });
});

describe("createEntryInput", () => {
  it("accepts a valid entry, trims the description and applies defaults", () => {
    const v = createEntryInput.parse({ description: "  Design review ", startAt: start, endAt: end });
    expect(v).toEqual({ description: "Design review", startAt: new Date("2026-12-05T08:00:00Z"), endAt: new Date("2026-12-05T09:30:00Z"), billable: false });
  });

  it("rejects an end before or equal to the start", () => {
    const before = createEntryInput.safeParse({ startAt: end, endAt: start });
    expect(before.success).toBe(false);
    expect(messages(before)).toContain("End time must be after start time.");
    expect(createEntryInput.safeParse({ startAt: start, endAt: start }).success).toBe(false);
  });

  it("rejects a description over 3000 characters and accepts exactly 3000", () => {
    const long = createEntryInput.safeParse({ description: "x".repeat(MAX_DESCRIPTION_LENGTH + 1), startAt: start, endAt: end });
    expect(long.success).toBe(false);
    expect(messages(long)[0]).toMatch(/at most 3000/);
    expect(createEntryInput.safeParse({ description: "x".repeat(MAX_DESCRIPTION_LENGTH), startAt: start, endAt: end }).success).toBe(true);
  });

  it("rejects timestamps missing an offset", () => {
    const r = createEntryInput.safeParse({ startAt: "2026-12-05T09:00:00", endAt: "2026-12-05T10:00:00" });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(["startAt", "endAt"]));
  });

  it("allows 999 hours but not one second more", () => {
    const s = new Date("2026-01-01T00:00:00Z");
    expect(createEntryInput.safeParse({ startAt: s, endAt: new Date(s.getTime() + MAX_ENTRY_SECONDS * 1000) }).success).toBe(true);
    const over = createEntryInput.safeParse({ startAt: s, endAt: new Date(s.getTime() + (MAX_ENTRY_SECONDS + 1) * 1000) });
    expect(messages(over)).toContain("An entry can't be longer than 999 hours.");
  });

  it("rejects unknown keys such as a client-supplied userId or workspaceId", () => {
    expect(createEntryInput.safeParse({ startAt: start, endAt: end, userId: "someone" }).success).toBe(false);
    expect(startTimerInput.safeParse({ workspaceId: "x" }).success).toBe(false);
  });
});

describe("startTimerInput / updateEntryPatch", () => {
  it("defaults an empty start to no description, not billable", () => {
    expect(startTimerInput.parse({})).toEqual({ description: "", billable: false });
  });

  it("requires at least one field in a patch", () => {
    expect(updateEntryPatch.safeParse({}).success).toBe(false);
    expect(updateEntryPatch.parse({ billable: true })).toEqual({ billable: true });
  });
});

describe("listEntriesInput", () => {
  it("needs to after from and at most 366 days", () => {
    expect(listEntriesInput.safeParse({ from: end, to: start }).success).toBe(false);
    expect(listEntriesInput.safeParse({ from: "2026-01-01T00:00:00Z", to: "2027-06-01T00:00:00Z" }).success).toBe(false);
    expect(listEntriesInput.safeParse({ from: start, to: end }).success).toBe(true);
  });
});

describe("restoreSnapshot", () => {
  it("accepts a deleted row (extra columns ignored) and rejects a non-uuid id", () => {
    const row = {
      id: crypto.randomUUID(),
      workspaceId: crypto.randomUUID(),
      userId: "u1",
      description: "x",
      startedAt: new Date(start),
      endedAt: new Date(end),
      durationSeconds: 5400,
      billable: false,
      createdBy: "u1",
      createdAt: new Date(start),
      updatedAt: new Date(end),
    };
    const parsed = restoreSnapshot.parse(row);
    expect(parsed).not.toHaveProperty("workspaceId");
    expect(restoreSnapshot.safeParse({ ...row, id: "1 or 1=1" }).success).toBe(false);
  });
});

describe("rangeProblem", () => {
  it("returns null for a valid range", () => {
    expect(rangeProblem(new Date(start), new Date(end))).toBeNull();
  });
});

describe("time bounds and the running rule", () => {
  it("entry times must be in [2000, 2100)", () => {
    expect(entryInstant.safeParse("2000-01-01T00:00:00Z").success).toBe(true);
    expect(entryInstant.safeParse("1999-12-31T23:59:59Z").success).toBe(false);
    expect(entryInstant.safeParse("1926-05-01T00:00:00Z").success).toBe(false);
    expect(entryInstant.safeParse("2100-01-01T00:00:00Z").success).toBe(false);
    expect(updateEntryPatch.safeParse({ startAt: "1926-05-01T00:00:00Z" }).success).toBe(false);
  });

  it("a running timer can't start in the future or more than 999h before now", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    expect(runningProblem(new Date(now.getTime() - MAX_ENTRY_SECONDS * 1000), now)).toBeNull();
    expect(runningProblem(new Date(now.getTime() - (MAX_ENTRY_SECONDS + 1) * 1000), now)).toBe("A running timer can't be longer than 999 hours.");
    expect(runningProblem(new Date(now.getTime() + 1000), now)).toBe("A running timer can't start in the future.");
  });

  it("restore snapshots are capped like create: 1900 to 2026 and over 999h are rejected", () => {
    const base = { id: crypto.randomUUID(), userId: "u1", description: "", billable: false };
    expect(restoreSnapshot.safeParse({ ...base, startedAt: "1900-01-01T00:00:00Z", endedAt: "2026-01-01T00:00:00Z" }).success).toBe(false);
    expect(restoreSnapshot.safeParse({ ...base, startedAt: "2026-01-01T00:00:00Z", endedAt: "2026-02-12T16:00:00Z" }).success).toBe(false);
    expect(restoreSnapshot.safeParse({ ...base, startedAt: "1950-01-01T00:00:00Z", endedAt: null }).success).toBe(false);
    expect(restoreSnapshot.safeParse({ ...base, startedAt: "2026-01-01T00:00:00Z", endedAt: "2026-01-01T01:00:00Z" }).success).toBe(true);
  });
});
