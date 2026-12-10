import { describe, expect, it } from "vitest";
import { editEntryDuration, editEntryRange, rangeFields } from "./entry-edit";

const NY = "America/New_York";
const at = (iso: string) => new Date(iso);

describe("rangeFields", () => {
  it("shows the start's local date and both local clocks", () => {
    const f = rangeFields({ startedAt: at("2026-12-09T14:00:00Z"), endedAt: at("2026-12-09T15:30:00Z") }, NY);
    expect(f).toEqual({ date: "2026-12-09", start: "09:00", end: "10:30", endDayOffset: 0 });
  });

  it("counts the days an overnight entry's end falls after its date", () => {
    const f = rangeFields({ startedAt: at("2026-12-10T03:00:00Z"), endedAt: at("2026-12-10T06:00:00Z") }, NY);
    expect(f).toEqual({ date: "2026-12-09", start: "22:00", end: "01:00", endDayOffset: 1 });
  });
});

describe("editEntryDuration: the start stays and the end moves", () => {
  const entry = { startedAt: at("2026-12-09T14:00:00Z"), endedAt: at("2026-12-09T15:00:00Z") };

  it.each([
    ["1h15m", "2026-12-09T15:15:00Z"],
    ["1:15", "2026-12-09T15:15:00Z"],
    ["90m", "2026-12-09T15:30:00Z"],
    ["1.5", "2026-12-09T15:30:00Z"],
    ["45s", "2026-12-09T14:00:45Z"],
  ])("reads %j", (text, end) => {
    expect(editEntryDuration(entry, text)).toEqual({ ok: true, startAt: entry.startedAt, endAt: at(end) });
  });

  it("keeps the seconds of the start", () => {
    const e = { startedAt: at("2026-12-09T14:00:07Z"), endedAt: at("2026-12-09T14:00:18Z") };
    expect(editEntryDuration(e, "1h")).toEqual({ ok: true, startAt: e.startedAt, endAt: at("2026-12-09T15:00:07Z") });
  });

  it.each([
    ["", "Enter a duration."],
    ["abc", "Use a format like 1:30, 1h 30m, 90m or 1.5."],
    ["-1h", "Duration can't be negative."],
    ["1000h", "Duration can't be longer than 999 hours."],
    ["0", "The entry must be longer than zero."],
  ])("rejects %j", (text, error) => {
    expect(editEntryDuration(entry, text)).toEqual({ ok: false, error });
  });
});

describe("editEntryRange", () => {
  const entry = { startedAt: at("2026-12-09T14:00:00Z"), endedAt: at("2026-12-09T15:00:00Z") };
  const same = rangeFields(entry, NY);
  const edit = (change: Partial<typeof same>) => editEntryRange({ ...same, ...change }, entry, NY);

  it("returns the unchanged instants for unchanged fields", () => {
    expect(edit({})).toEqual({ ok: true, startAt: entry.startedAt, endAt: entry.endedAt });
  });

  it("reads the clocks in the user's zone", () => {
    expect(edit({ start: "9:30", end: "1130" })).toEqual({ ok: true, startAt: at("2026-12-09T14:30:00Z"), endAt: at("2026-12-09T16:30:00Z") });
  });

  it("keeps the local times when the date changes, across a DST change", () => {
    const r = edit({ date: "2026-03-09" });
    expect(r).toEqual({ ok: true, startAt: at("2026-03-09T13:00:00Z"), endAt: at("2026-03-09T14:00:00Z") });
  });

  it("keeps an overnight entry overnight when only the date changes", () => {
    const night = { startedAt: at("2026-12-10T03:00:00Z"), endedAt: at("2026-12-10T06:00:00Z") };
    const f = rangeFields(night, NY);
    expect(editEntryRange({ ...f, date: "2026-12-12" }, night, NY)).toEqual({ ok: true, startAt: at("2026-12-13T03:00:00Z"), endAt: at("2026-12-13T06:00:00Z") });
  });

  it("keeps the seconds of a field that was not touched", () => {
    const e = { startedAt: at("2026-12-09T14:00:07Z"), endedAt: at("2026-12-09T14:00:18Z") };
    const f = rangeFields(e, NY);
    expect(editEntryRange({ ...f, date: "2026-12-08" }, e, NY)).toEqual({ ok: true, startAt: at("2026-12-08T14:00:07Z"), endAt: at("2026-12-08T14:00:18Z") });
    expect(editEntryRange({ ...f, end: "10:00" }, e, NY)).toEqual({ ok: true, startAt: at("2026-12-09T14:00:07Z"), endAt: at("2026-12-09T15:00:00Z") });
  });

  it.each([
    [{ end: "08:00" }, "End time must be after start time."],
    [{ end: "09:00" }, "End time must be after start time."],
    [{ start: "11:00" }, "End time must be after start time."],
    [{ start: "25:00" }, "Enter a start time like 09:00."],
    [{ end: "soon" }, "Enter an end time like 17:00."],
    [{ date: "2026-02-30" }, "Pick a date."],
    [{ date: "" }, "Pick a date."],
    [{ date: "1999-12-31" }, "Times must be between the years 2000 and 2099."],
  ])("rejects %j", (change, error) => {
    expect(edit(change)).toEqual({ ok: false, error });
  });
});
