import { describe, expect, it } from "vitest";
import { NO_EDITS } from "@/components/tracker/entry-edits";
import { createFormatter, DEFAULT_PREFERENCES, type DisplayPrefs } from "@/lib/format";
import { applyCalendarEdits, runningRange } from "./calendar-edits";
import type { CalendarEntry } from "./types";

const entry = (id: string, finished: boolean): CalendarEntry => ({
  id,
  description: id,
  billable: false,
  startedAt: new Date("2026-03-09T09:00:00Z"),
  endedAt: finished ? new Date("2026-03-09T10:00:00Z") : null,
  durationSeconds: finished ? 3600 : null,
  project: null,
  tags: [],
});

const entries = [entry("done", true), entry("live", false)];

describe("applyCalendarEdits", () => {
  it("shows an edit of the running timer, which stays running", () => {
    const startedAt = new Date("2026-03-09T08:00:00Z");
    const out = applyCalendarEdits(entries, { ...NO_EDITS, patched: { live: { description: "new", startedAt } } });
    expect(out.find((e) => e.id === "live")).toEqual({ ...entry("live", false), description: "new", startedAt });
  });

  it("hides a deleted running timer and leaves the finished entry alone", () => {
    const out = applyCalendarEdits(entries, { ...NO_EDITS, removed: ["live"] });
    expect(out).toEqual([entry("done", true)]);
  });

  it("returns untouched finished entries as the same objects", () => {
    expect(applyCalendarEdits(entries, NO_EDITS)[0]).toBe(entries[0]);
  });
});

describe("runningRange", () => {
  const NY = "America/New_York";
  const now = new Date("2026-03-10T15:00:00Z");
  const formatter = (prefs: Partial<DisplayPrefs> = {}) => createFormatter({ ...DEFAULT_PREFERENCES, timeZone: NY, ...prefs });

  it("ends in now, never in a time", () => {
    expect(runningRange(new Date("2026-03-10T13:30:00Z"), now, formatter())).toBe("9:30 AM – now");
    expect(runningRange(now, now, formatter())).toBe("11:00 AM – now");
  });

  it("names the day of a timer started before today", () => {
    expect(runningRange(new Date("2026-03-10T02:00:00Z"), now, formatter())).toBe("Mar 9, 10:00 PM – now");
  });

  it("follows the user's time and date formats", () => {
    const prefs = formatter({ timeFormat: "24h", dateFormat: "DD/MM/YYYY" });
    expect(runningRange(new Date("2026-03-10T02:00:00Z"), now, prefs)).toBe("9 Mar, 22:00 – now");
  });
});
