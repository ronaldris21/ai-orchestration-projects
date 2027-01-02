import { describe, expect, it } from "vitest";
import { DURATION_FORMATS } from "@/config/preferences";
import { createFormatter, DEFAULT_PREFERENCES } from "@/lib/format";
import type { DurationFormat } from "@/lib/time";
import { cellText, moveCell, placeStart, planCellEdit, type CellEntry } from "./cells";

const HOUR = 3600;
const one = [{ id: "a", seconds: 2 * HOUR }];
const two = [
  { id: "a", seconds: HOUR },
  { id: "b", seconds: HOUR / 2 },
];
const MANY = "This day has 2 entries, so edit them in the tracker.";

const reading = (durationFormat: DurationFormat) => createFormatter({ ...DEFAULT_PREFERENCES, timeZone: "UTC", durationFormat });
const plan = (entries: CellEntry[], typed: string, durationFormat: DurationFormat = "compact") => planCellEdit(entries, typed, reading(durationFormat));

describe("planCellEdit", () => {
  it("creates one entry for the typed duration in an empty cell, in every parseDuration form", () => {
    for (const typed of ["2", "2:00", "2h", "120m", "2.0"]) expect(plan([], typed)).toEqual({ kind: "create", seconds: 2 * HOUR });
  });

  it("changes the duration of the only entry, larger or smaller", () => {
    expect(plan(one, "3")).toEqual({ kind: "update", id: "a", seconds: 3 * HOUR });
    expect(plan(one, "0:30")).toEqual({ kind: "update", id: "a", seconds: HOUR / 2 });
  });

  it("adds an entry for the difference when several entries get a larger value", () => {
    expect(plan(two, "4")).toEqual({ kind: "create", seconds: 2.5 * HOUR });
  });

  it("refuses a smaller value, and clearing, when the cell has several entries", () => {
    for (const typed of ["1", "", "0"]) expect(plan(two, typed)).toEqual({ kind: "refuse", message: MANY });
  });

  it("deletes the only entry when the cell is cleared", () => {
    expect(plan(one, "")).toEqual({ kind: "delete", id: "a" });
    expect(plan(one, "  ")).toEqual({ kind: "delete", id: "a" });
    expect(plan(one, "0")).toEqual({ kind: "delete", id: "a" });
  });

  it("does nothing for an empty cell left empty, or a value that reads the same as the cell", () => {
    expect(plan([], "")).toEqual({ kind: "none" });
    expect(plan([], "0")).toEqual({ kind: "none" });
    expect(plan(one, "2:00")).toEqual({ kind: "none" });
    expect(plan(one, "2")).toEqual({ kind: "none" });
    expect(plan(two, "1:30")).toEqual({ kind: "none" });
    // 1:29:45 reads 1:30: leaving it as it reads keeps the seconds.
    expect(plan([{ id: "a", seconds: 5385 }], "1:30")).toEqual({ kind: "none" });
  });

  it("reads the cell in the user's duration format, so what the cell shows changes nothing when typed back", () => {
    const uneven = [{ id: "a", seconds: 4801 }];
    for (const format of DURATION_FORMATS) expect(plan(uneven, cellText(uneven, reading(format)), format)).toEqual({ kind: "none" });
    // 1:20:01 reads 1.33 in decimal: 1:20 reads the same there, and is a change for someone who sees the seconds.
    expect(plan(uneven, "1:20", "decimal")).toEqual({ kind: "none" });
    expect(plan(uneven, "1:20", "full")).toEqual({ kind: "update", id: "a", seconds: 4800 });
  });

  it("says why a value isn't a duration", () => {
    expect(plan(one, "abc")).toEqual({ kind: "invalid", message: "Use a format like 1:30, 1h 30m, 90m or 1.5." });
    expect(plan([], "-1")).toEqual({ kind: "invalid", message: "Duration can't be negative." });
  });
});

describe("cellText", () => {
  it("is empty without entries, else the total in the user's duration format", () => {
    expect(cellText([], reading("full"))).toBe("");
    expect(DURATION_FORMATS.map((format) => cellText(two, reading(format)))).toEqual(["1:30:00", "1:30", "1.50"]);
  });
});
describe("placeStart", () => {
  const zone = "America/New_York";
  const span = (from: string, to: string) => ({ startedAt: new Date(from), endedAt: new Date(to) });

  it("starts at 09:00 local on a day with nothing tracked, also on the day the clocks change", () => {
    expect(placeStart("2026-03-10", [], zone).toISOString()).toBe("2026-03-10T13:00:00.000Z");
    expect(placeStart("2026-03-08", [], zone).toISOString()).toBe("2026-03-08T13:00:00.000Z");
    expect(placeStart("2026-03-07", [], zone).toISOString()).toBe("2026-03-07T14:00:00.000Z");
  });

  it("starts where the latest entry of the day ends, so nothing overlaps", () => {
    const others = [span("2026-03-10T16:00:00Z", "2026-03-10T17:30:00Z"), span("2026-03-10T13:00:00Z", "2026-03-10T14:00:00Z")];
    expect(placeStart("2026-03-10", others, zone).toISOString()).toBe("2026-03-10T17:30:00.000Z");
  });

  it("keeps 09:00 when everything that day ended earlier", () => {
    expect(placeStart("2026-03-10", [span("2026-03-10T10:00:00Z", "2026-03-10T11:00:00Z")], zone).toISOString()).toBe("2026-03-10T13:00:00.000Z");
  });

  it("stays on its own day when the latest entry runs past midnight (the overlap question then asks)", () => {
    const others = [span("2026-03-10T23:00:00Z", "2026-03-11T06:00:00Z")];
    expect(placeStart("2026-03-10", others, zone).toISOString()).toBe("2026-03-10T13:00:00.000Z");
  });
});

describe("moveCell", () => {
  const size = { rows: 3, cols: 7 };
  const at = { row: 1, col: 3 };
  const inside = { atStart: false, atEnd: false };
  const all = { atStart: true, atEnd: true };

  it("moves up and down with the arrows and Enter, staying inside the grid", () => {
    expect(moveCell("ArrowUp", at, size, inside)).toEqual({ row: 0, col: 3 });
    expect(moveCell("ArrowDown", at, size, inside)).toEqual({ row: 2, col: 3 });
    expect(moveCell("Enter", at, size, inside)).toEqual({ row: 2, col: 3 });
    expect(moveCell("ArrowUp", { row: 0, col: 3 }, size, inside)).toBeNull();
    expect(moveCell("Enter", { row: 2, col: 3 }, size, inside)).toBeNull();
  });

  it("moves left and right only from the matching edge of the text, so the caret still moves inside it", () => {
    expect(moveCell("ArrowLeft", at, size, all)).toEqual({ row: 1, col: 2 });
    expect(moveCell("ArrowRight", at, size, all)).toEqual({ row: 1, col: 4 });
    expect(moveCell("ArrowLeft", at, size, inside)).toBeNull();
    expect(moveCell("ArrowRight", at, size, inside)).toBeNull();
    expect(moveCell("ArrowRight", { row: 1, col: 6 }, size, all)).toBeNull();
    expect(moveCell("ArrowLeft", { row: 1, col: 0 }, size, all)).toBeNull();
  });

  it("leaves other keys alone", () => {
    expect(moveCell("a", at, size, all)).toBeNull();
    expect(moveCell("Tab", at, size, all)).toBeNull();
  });
});
