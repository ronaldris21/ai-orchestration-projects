import { describe, expect, it } from "vitest";
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_ENTRY_SECONDS,
  MAX_TAGS_PER_ENTRY,
  createEntryInput,
  instant,
  listEntriesInput,
  entryInstant,
  rangeProblem,
  resolveBillable,
  restoreSnapshot,
  runningProblem,
  runningTimerPatch,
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
    expect(v).toEqual({ description: "Design review", startAt: new Date("2026-12-05T08:00:00Z"), endAt: new Date("2026-12-05T09:30:00Z"), projectId: null, tagIds: [] });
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
  it("defaults an empty start to no description, no project, no tags, and leaves billable unsent", () => {
    const v = startTimerInput.parse({});
    expect(v).toEqual({ description: "", projectId: null, tagIds: [] });
    expect(v.billable).toBeUndefined();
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

const PROJECT = crypto.randomUUID();
const TAG_A = crypto.randomUUID();
const TAG_B = crypto.randomUUID();

describe("project and tags in the inputs", () => {
  it("accepts a project id or null, and tag ids, on start, create, both patches and the snapshot", () => {
    expect(startTimerInput.parse({ projectId: PROJECT, tagIds: [TAG_A] })).toMatchObject({ projectId: PROJECT, tagIds: [TAG_A] });
    expect(startTimerInput.parse({ projectId: null })).toMatchObject({ projectId: null });
    expect(createEntryInput.parse({ startAt: start, endAt: end, projectId: PROJECT, tagIds: [TAG_A, TAG_B] })).toMatchObject({ projectId: PROJECT, tagIds: [TAG_A, TAG_B] });
    expect(updateEntryPatch.parse({ projectId: null })).toEqual({ projectId: null });
    expect(updateEntryPatch.parse({ tagIds: [] })).toEqual({ tagIds: [] });
    expect(runningTimerPatch.parse({ projectId: PROJECT })).toEqual({ projectId: PROJECT });
    expect(runningTimerPatch.parse({ tagIds: [TAG_A] })).toEqual({ tagIds: [TAG_A] });
  });

  it("leaves projectId and tagIds alone in a patch that doesn't send them (undefined means unchanged)", () => {
    const v = updateEntryPatch.parse({ description: "x" });
    expect(v.projectId).toBeUndefined();
    expect(v.tagIds).toBeUndefined();
  });

  it("de-duplicates tag ids, keeping the first occurrence", () => {
    expect(startTimerInput.parse({ tagIds: [TAG_A, TAG_B, TAG_A] }).tagIds).toEqual([TAG_A, TAG_B]);
    expect(updateEntryPatch.parse({ tagIds: [TAG_B, TAG_B] }).tagIds).toEqual([TAG_B]);
  });

  it("rejects more than 50 tags and accepts exactly 50", () => {
    const ids = (n: number) => Array.from({ length: n }, () => crypto.randomUUID());
    expect(MAX_TAGS_PER_ENTRY).toBe(50);
    expect(startTimerInput.safeParse({ tagIds: ids(51) }).success).toBe(false);
    expect(startTimerInput.safeParse({ tagIds: ids(50) }).success).toBe(true);
  });

  it("rejects a non-uuid project or tag id before it can reach the database", () => {
    expect(startTimerInput.safeParse({ projectId: "1 or 1=1" }).success).toBe(false);
    expect(startTimerInput.safeParse({ tagIds: ["nope"] }).success).toBe(false);
    expect(updateEntryPatch.safeParse({ projectId: "x" }).success).toBe(false);
  });

  it("counts a project or tag change as something to update", () => {
    expect(updateEntryPatch.safeParse({ projectId: null }).success).toBe(true);
    expect(runningTimerPatch.safeParse({ tagIds: [] }).success).toBe(true);
    expect(updateEntryPatch.safeParse({}).success).toBe(false);
  });

  it("restoreSnapshot carries the project and tags, defaulting to none for an old snapshot", () => {
    const row = { id: crypto.randomUUID(), userId: "u1", description: "", startedAt: new Date(start), endedAt: new Date(end), billable: false };
    expect(restoreSnapshot.parse(row)).toMatchObject({ projectId: null, tagIds: [] });
    expect(restoreSnapshot.parse({ ...row, projectId: PROJECT, tagIds: [TAG_A, TAG_A] })).toMatchObject({ projectId: PROJECT, tagIds: [TAG_A] });
  });
});

describe("resolveBillable", () => {
  const project = (billableByDefault: boolean) => ({ billableByDefault });
  it.each([
    ["an explicit value wins over the new project's default", { explicit: false, current: true, newProject: project(true) }, false],
    ["an explicit true wins over a non-billable project", { explicit: true, current: false, newProject: project(false) }, true],
    ["an explicit value with no project change is used", { explicit: true, current: false, newProject: null }, true],
    ["a newly set project's default applies when billable isn't sent (true)", { explicit: undefined, current: false, newProject: project(true) }, true],
    ["a newly set project's default applies when billable isn't sent (false)", { explicit: undefined, current: true, newProject: project(false) }, false],
    ["no new project and nothing sent keeps the current value (true)", { explicit: undefined, current: true, newProject: null }, true],
    ["no new project and nothing sent keeps the current value (false)", { explicit: undefined, current: false, newProject: null }, false],
  ] as const)("%s", (_name, args, expected) => {
    expect(resolveBillable(args)).toBe(expected);
  });
});
