import { describe, expect, it } from "vitest";
import { buildSheet, gridRows, sheetTotals, timesheetHref, type SheetEntry } from "./sheet";

const dates = ["2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14", "2026-03-15"];
const zone = "America/New_York";
const site = { id: "p1", name: "Website", color: "#2563eb", clientName: "Acme" };
const audit = { id: "p2", name: "audit", color: "#16a34a", clientName: null };

const entry = (id: string, start: string, seconds: number | null, project: typeof site | typeof audit | null = site): SheetEntry => ({
  id,
  startedAt: new Date(start),
  durationSeconds: seconds,
  project,
});

describe("buildSheet", () => {
  it("has one row per project, by name, with entries without a project last", () => {
    const rows = buildSheet([entry("a", "2026-03-09T14:00:00Z", 60, null), entry("b", "2026-03-09T14:00:00Z", 60), entry("c", "2026-03-10T14:00:00Z", 60, audit)], dates, zone);
    expect(rows.map((r) => r.project.name)).toEqual(["audit", "Website", "No project"]);
  });

  it("puts an entry in the day it starts in the user's zone, and keeps a day's entries together", () => {
    // 03:00 UTC on the 10th is still the evening of the 9th in New York.
    const [row] = buildSheet([entry("a", "2026-03-10T03:00:00Z", 3600), entry("b", "2026-03-09T14:00:00Z", 1800)], dates, zone);
    expect(row!.cells[0]).toEqual([
      { id: "b", seconds: 1800 },
      { id: "a", seconds: 3600 },
    ]);
    expect(row!.cells.slice(1).every((c) => c.length === 0)).toBe(true);
  });

  it("shows the row of a running timer without counting it", () => {
    const rows = buildSheet([entry("r", "2026-03-11T14:00:00Z", null)], dates, zone);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.cells.every((c) => c.length === 0)).toBe(true);
  });

  it("leaves out an entry that starts outside the week", () => {
    expect(buildSheet([entry("a", "2026-03-16T14:00:00Z", 60)], dates, zone)).toEqual([]);
  });
});

describe("gridRows", () => {
  it("keeps the rows already on screen in place, empty ones included, and appends rows new to the week", () => {
    const rows = buildSheet([entry("a", "2026-03-09T14:00:00Z", 60), entry("c", "2026-03-09T15:00:00Z", 60, audit)], dates, zone);
    const emptied = { id: "p3", name: "Added", color: "#000000", clientName: null };
    const shown = gridRows([site, emptied], rows, 7);
    expect(shown.map((r) => r.project.name)).toEqual(["Website", "Added", "audit"]);
    expect(shown[1]!.cells).toEqual([[], [], [], [], [], [], []]);
    expect(shown[0]!.cells[0]).toEqual([{ id: "a", seconds: 60 }]);
  });
});

describe("sheetTotals", () => {
  it("adds exact seconds per row, per column and in all", () => {
    const rows = buildSheet([entry("a", "2026-03-09T14:00:00Z", 7200), entry("b", "2026-03-10T14:00:00Z", 5400), entry("c", "2026-03-10T16:00:00Z", 59, audit)], dates, zone);
    expect(sheetTotals(rows.map((r) => r.cells))).toEqual({ rows: [59, 12600], columns: [7200, 5459, 0, 0, 0, 0, 0], grand: 12659 });
  });

  it("is all zeros for a week with no rows", () => {
    expect(sheetTotals([])).toEqual({ rows: [], columns: [0, 0, 0, 0, 0, 0, 0], grand: 0 });
  });
});

describe("timesheetHref", () => {
  it("keeps the week and the teammate in the URL, and leaves out what is the default", () => {
    expect(timesheetHref()).toBe("/timesheet");
    expect(timesheetHref("2026-03-09")).toBe("/timesheet?week=2026-03-09");
    expect(timesheetHref("2026-03-09", "")).toBe("/timesheet?week=2026-03-09");
    expect(timesheetHref(undefined, "a b&c")).toBe("/timesheet?member=a+b%26c");
    expect(timesheetHref("2026-03-09", "u1")).toBe("/timesheet?week=2026-03-09&member=u1");
  });
});
