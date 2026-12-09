import { describe, expect, it } from "vitest";
import { editManualField, endDayOffset, manualEntryRange, parseClock, planManualSubmit, type ManualFields } from "./manual-entry";

const fields = (start: string, end: string, duration: string): ManualFields => ({ start, end, duration });

describe("parseClock", () => {
  it.each([
    ["09:00", 540],
    ["9:05", 545],
    ["0:00", 0],
    ["23:59", 1439],
    ["9", 540],
    ["900", 540],
    ["2200", 1320],
    [" 22:00 ", 1320],
  ])("reads %j as minute %i", (text, minutes) => expect(parseClock(text)).toBe(minutes));

  it.each(["", "24:00", "9:60", "ab", "1:2:3", "12345", "-1:00", "9.5"])("rejects %j", (text) => expect(parseClock(text)).toBeNull());
});

describe("editManualField: start and end set the duration", () => {
  it("fills the duration when the end is edited", () => {
    expect(editManualField(fields("09:00", "09:00", "0:00:00"), "end", "10:30")).toEqual(fields("09:00", "10:30", "1:30:00"));
  });

  it("recomputes the duration when the start is edited", () => {
    expect(editManualField(fields("09:00", "10:30", "1:30:00"), "start", "10:00")).toEqual(fields("10:00", "10:30", "0:30:00"));
  });

  it("treats an end earlier than the start as the next day", () => {
    expect(editManualField(fields("22:00", "22:00", "0:00:00"), "end", "01:00")).toEqual(fields("22:00", "01:00", "3:00:00"));
  });

  it("gives an empty span for an equal start and end, not 24 hours", () => {
    expect(editManualField(fields("09:00", "10:00", "1:00:00"), "end", "09:00").duration).toBe("0:00:00");
  });

  it("leaves the other fields alone while the edited one isn't a time yet", () => {
    expect(editManualField(fields("09:00", "10:30", "1:30:00"), "end", "1x")).toEqual(fields("09:00", "1x", "1:30:00"));
  });
});

describe("editManualField: a typed duration moves the end", () => {
  it("sets the end from start plus duration", () => {
    expect(editManualField(fields("09:00", "09:00", "0:00:00"), "duration", "1:30")).toEqual(fields("09:00", "10:30", "1:30"));
  });

  it("wraps past midnight", () => {
    expect(editManualField(fields("22:00", "22:00", "0:00:00"), "duration", "3h").end).toBe("01:00");
  });

  it("accepts the duration forms parseDuration does", () => {
    expect(editManualField(fields("08:00", "08:00", ""), "duration", "90m").end).toBe("09:30");
  });

  it("keeps the end when the duration isn't valid", () => {
    expect(editManualField(fields("09:00", "10:30", "1:30:00"), "duration", "abc").end).toBe("10:30");
  });
});

describe("endDayOffset", () => {
  it("is 0 within a day", () => expect(endDayOffset(fields("09:00", "10:30", "1:30"))).toBe(0));
  it("is 1 when the entry crosses midnight", () => expect(endDayOffset(fields("22:00", "01:00", "3:00:00"))).toBe(1));
  it("counts whole days for long durations", () => expect(endDayOffset(fields("09:00", "15:00", "54:00:00"))).toBe(2));
  it("is 0 when the fields aren't usable", () => expect(endDayOffset(fields("", "01:00", "x"))).toBe(0));
});

describe("manualEntryRange", () => {
  const berlin = "Europe/Berlin";

  it("resolves the date and start in the user's time zone to UTC instants", () => {
    const r = manualEntryRange(fields("09:00", "10:30", "1:30:00"), "2026-12-04", berlin);
    expect(r).toEqual({ ok: true, startAt: new Date("2026-12-04T08:00:00Z"), endAt: new Date("2026-12-04T09:30:00Z") });
  });

  it("ends on the next day for an overnight entry", () => {
    const r = manualEntryRange(fields("22:00", "01:00", "3:00:00"), "2026-12-04", berlin);
    expect(r).toEqual({ ok: true, startAt: new Date("2026-12-04T21:00:00Z"), endAt: new Date("2026-12-05T00:00:00Z") });
  });

  it("uses the exact duration, seconds included", () => {
    const r = manualEntryRange(fields("09:00", "10:30", "1:30:15"), "2026-12-04", "UTC");
    expect(r).toEqual({ ok: true, startAt: new Date("2026-12-04T09:00:00Z"), endAt: new Date("2026-12-04T10:30:15Z") });
  });

  it("is exact across a DST change", () => {
    const r = manualEntryRange(fields("00:00", "08:00", "8:00:00"), "2026-03-29", berlin);
    expect(r.ok && r.endAt.getTime() - r.startAt.getTime()).toBe(8 * 3600_000);
  });

  it.each([
    [fields("", "10:00", "1:00:00"), "2026-12-04", "Enter a start time like 09:00."],
    [fields("09:00", "10:00", ""), "2026-12-04", "Enter a duration."],
    [fields("09:00", "09:00", "0:00:00"), "2026-12-04", "The entry must be longer than zero."],
    [fields("09:00", "10:00", "1:00:00"), "", "Pick a date."],
    [fields("09:00", "10:00", "1:00:00"), "2026-13-45", "Pick a date."],
    [fields("09:00", "10:00", "1000:00:00"), "2026-12-04", "Duration can't be longer than 999 hours."],
  ])("refuses %j on %j", (f, date, error) => expect(manualEntryRange(f, date, "UTC")).toEqual({ ok: false, error }));
});

describe("planManualSubmit: an end before the start is asked about, never saved unasked", () => {
  const plan = (f: ManualFields, edited: "start" | "end" | "duration" = "end", confirmed = false) => planManualSubmit({ fields: f, edited, date: "2026-12-04", timeZone: "UTC", overnightConfirmed: confirmed });

  it("saves an ordinary pair", () => {
    expect(plan(fields("09:00", "10:30", "1:30:00"))).toEqual({ kind: "save", startAt: new Date("2026-12-04T09:00:00Z"), endAt: new Date("2026-12-04T10:30:00Z") });
  });

  it("asks for 15:00 to 14:00 and says it would be 23 hours long", () => {
    expect(plan(fields("15:00", "14:00", "23:00:00"))).toEqual({ kind: "confirm-overnight", seconds: 23 * 3600 });
  });

  it("asks for 22:00 to 01:00, and the confirmed answer saves 3h across midnight", () => {
    expect(plan(fields("22:00", "01:00", "3:00:00"))).toEqual({ kind: "confirm-overnight", seconds: 3 * 3600 });
    expect(plan(fields("22:00", "01:00", "3:00:00"), "end", true)).toEqual({ kind: "save", startAt: new Date("2026-12-04T22:00:00Z"), endAt: new Date("2026-12-05T01:00:00Z") });
  });

  it("asks when the start was the field edited last", () => {
    expect(plan(fields("15:00", "14:00", "23:00:00"), "start").kind).toBe("confirm-overnight");
  });

  it("does not ask when the user typed the duration themselves: 22:00 for 3h ends at 01:00 on purpose", () => {
    expect(plan(fields("22:00", "01:00", "3:00:00"), "duration").kind).toBe("save");
  });

  it("keeps the zero-length error for equal times, without asking", () => {
    expect(plan(fields("09:00", "09:00", "0:00:00"))).toEqual({ kind: "error", error: "The entry must be longer than zero." });
  });

  it("returns the field errors before asking", () => {
    expect(plan(fields("", "01:00", "3:00:00"))).toEqual({ kind: "error", error: "Enter a start time like 09:00." });
  });
});
