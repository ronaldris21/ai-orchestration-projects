import { describe, expect, it } from "vitest";
import { groupEntriesByWeekAndDay } from "@/lib/time";
import { applyEdits, editsReducer, NO_EDITS } from "./entry-edits";
import type { EntryView } from "./entry-row";

const entry = (id: string, over: Partial<EntryView> = {}): EntryView => ({
  id,
  description: id,
  billable: false,
  startedAt: new Date("2026-12-01T09:00:00Z"),
  endedAt: new Date("2026-12-01T10:00:00Z"),
  durationSeconds: 3600,
  project: null,
  tags: [],
  ...over,
});

const [a, b, c] = [entry("a"), entry("b"), entry("c")];

describe("applyEdits", () => {
  it("returns the same entries, by reference, when nothing was edited", () => {
    const out = applyEdits([a, b], NO_EDITS);
    expect(out).toEqual([a, b]);
    expect(out[0]).toBe(a);
  });

  it("patches one entry and leaves the others untouched", () => {
    const edits = editsReducer(NO_EDITS, { type: "patch", id: "b", patch: { description: "new", durationSeconds: 60 } });
    const out = applyEdits([a, b, c], edits);
    expect(out[0]).toBe(a);
    expect(out[1]).toMatchObject({ id: "b", description: "new", durationSeconds: 60, billable: false });
    expect(out[2]).toBe(c);
  });

  it("keeps patches of one entry together, the later one winning", () => {
    let edits = editsReducer(NO_EDITS, { type: "patch", id: "a", patch: { description: "one", billable: true } });
    edits = editsReducer(edits, { type: "patch", id: "a", patch: { description: "two" } });
    expect(applyEdits([a], edits)[0]).toMatchObject({ description: "two", billable: true });
  });

  it("hides a removed entry and shows it again when the removal is taken back", () => {
    const removed = editsReducer(NO_EDITS, { type: "remove", id: "b" });
    expect(applyEdits([a, b, c], removed).map((e) => e.id)).toEqual(["a", "c"]);
    expect(applyEdits([a, b, c], editsReducer(removed, { type: "restore", id: "b" })).map((e) => e.id)).toEqual(["a", "b", "c"]);
  });

  it("places an added entry right after its source", () => {
    const copy = entry("a2");
    const edits = editsReducer(NO_EDITS, { type: "add", entry: copy, after: "a" });
    expect(applyEdits([a, b], edits).map((e) => e.id)).toEqual(["a", "a2", "b"]);
  });

  it("does not list an added entry twice once the server list has it", () => {
    const edits = editsReducer(NO_EDITS, { type: "add", entry: entry("a2"), after: "a" });
    expect(applyEdits([a, entry("a2"), b], edits).map((e) => e.id)).toEqual(["a", "a2", "b"]);
  });

  it("appends an added entry whose source is not in the list", () => {
    const edits = editsReducer(NO_EDITS, { type: "add", entry: entry("x"), after: "gone" });
    expect(applyEdits([a], edits).map((e) => e.id)).toEqual(["a", "x"]);
  });

  it("edits and removals reach an added entry too", () => {
    let edits = editsReducer(NO_EDITS, { type: "add", entry: entry("a2"), after: "a" });
    edits = editsReducer(edits, { type: "patch", id: "a2", patch: { description: "copy" } });
    expect(applyEdits([a], edits)[1]).toMatchObject({ id: "a2", description: "copy" });
    expect(applyEdits([a], editsReducer(edits, { type: "remove", id: "a2" })).map((e) => e.id)).toEqual(["a"]);
  });
});

describe("applyEdits keeps one list across the first page and Load more", () => {
  const group = (entries: EntryView[]) =>
    groupEntriesByWeekAndDay(entries, { timeZone: "UTC", weekStartsOn: 1, now: new Date("2026-12-09T12:00:00Z") }).map((w) => ({
      week: w.weekStartDate,
      total: w.totalSeconds,
      ids: w.days.flatMap((d) => d.entries.map((e) => e.id)),
    }));
  const today = new Date("2026-12-09T09:00:00Z");
  const old = entry("old", { startedAt: new Date("2026-11-24T09:00:00Z"), endedAt: new Date("2026-11-24T10:00:00Z") });
  const todayEntry = entry("today", { startedAt: new Date("2026-12-09T08:00:00Z"), endedAt: new Date("2026-12-09T08:30:00Z"), durationSeconds: 1800 });
  const recent = entry("recent", { startedAt: new Date("2026-12-08T09:00:00Z"), endedAt: new Date("2026-12-08T10:00:00Z") });

  it("lists an id once when the first page and an older page both hold it", () => {
    expect(applyEdits([a, b, { ...a, description: "stale" }], NO_EDITS).map((e) => e.description)).toEqual(["a", "b"]);
  });

  it("moves an older-page entry to today without showing or counting it twice", () => {
    const edits = editsReducer(NO_EDITS, {
      type: "patch",
      id: "old",
      patch: { startedAt: today, endedAt: new Date(today.getTime() + 3_600_000) },
      entry: old,
    });
    const refetchedFirstPage = [{ ...old, startedAt: today, endedAt: new Date(today.getTime() + 3_600_000) }, recent];
    const weeks = group(applyEdits([...refetchedFirstPage, old], edits));
    expect(weeks).toEqual([{ week: "2026-12-07", total: 7200, ids: ["old", "recent"] }]);
  });

  it("keeps a first-page entry visible and counted when it moves into a loaded older week and the server's first page drops it", () => {
    const edits = editsReducer(NO_EDITS, {
      type: "patch",
      id: "recent",
      patch: { startedAt: new Date("2026-11-25T09:00:00Z"), endedAt: new Date("2026-11-25T10:00:00Z") },
      entry: recent,
    });
    const weeks = group(applyEdits([todayEntry, old], edits));
    expect(weeks.find((w) => w.week === "2026-11-23")).toEqual({ week: "2026-11-23", total: 7200, ids: ["recent", "old"] });
  });

  it("does not bring back a moved entry that was then deleted", () => {
    let edits = editsReducer(NO_EDITS, { type: "patch", id: "recent", patch: { description: "x" }, entry: recent });
    edits = editsReducer(edits, { type: "remove", id: "recent" });
    expect(applyEdits([old], edits).map((e) => e.id)).toEqual(["old"]);
  });
});
