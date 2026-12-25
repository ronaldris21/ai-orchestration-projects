import { describe, expect, it } from "vitest";
import { editEntryDuration, editEntryRange, editedEndOffset, movedTimes, rangeFields } from "./entry-edit";

const NY = "America/New_York";
const at = (iso: string) => new Date(iso);

describe("rangeFields", () => {
  it("shows the start's local date and both local clocks", () => {
    const f = rangeFields({ startedAt: at("2026-12-09T14:00:00Z"), endedAt: at("2026-12-09T15:30:00Z") }, NY);
    expect(f).toEqual({ date: "2026-12-09", start: "09:00", end: "10:30" });
  });

  it("reads an overnight entry's clocks on the start's date", () => {
    const f = rangeFields({ startedAt: at("2026-12-10T03:00:00Z"), endedAt: at("2026-12-10T06:00:00Z") }, NY);
    expect(f).toEqual({ date: "2026-12-09", start: "22:00", end: "01:00" });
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

describe("movedTimes: what a Save of the time editor sends (CLK-418)", () => {
  const span = (from: string, to: string) => ({ startedAt: at(from), endedAt: at(to) });
  const range = (from: string, to: string) => ({ startAt: at(from), endAt: at(to) });
  const entry = span("2026-12-09T14:00:00Z", "2026-12-09T15:00:00Z");

  it("sends only the side that moved, and nothing for the entry's own times", () => {
    expect(movedTimes(range("2026-12-09T14:00:00Z", "2026-12-09T16:00:00Z"), entry)).toEqual({ endAt: at("2026-12-09T16:00:00Z") });
    expect(movedTimes(range("2026-12-09T13:00:00Z", "2026-12-09T15:00:00Z"), entry)).toEqual({ startAt: at("2026-12-09T13:00:00Z") });
    expect(movedTimes(range("2026-12-09T14:00:00Z", "2026-12-09T15:00:00Z"), entry)).toBeNull();
  });

  it("sends only the moved side of an entry that already is a day or more: the other may have been fixed elsewhere", () => {
    const long = span("2026-12-08T09:00:00Z", "2026-12-09T15:00:00Z");
    expect(movedTimes(range("2026-12-08T08:00:00Z", "2026-12-09T15:00:00Z"), long)).toEqual({ startAt: at("2026-12-08T08:00:00Z") });
    expect(movedTimes(range("2026-12-08T09:00:00Z", "2026-12-09T16:00:00Z"), long)).toEqual({ endAt: at("2026-12-09T16:00:00Z") });
    const day = span("2026-12-08T09:00:00Z", "2026-12-09T09:00:00Z"); // exactly 24 h is a day already
    expect(movedTimes(range("2026-12-08T09:00:00Z", "2026-12-09T10:00:00Z"), day)).toEqual({ endAt: at("2026-12-09T10:00:00Z") });
  });

  it("sends both sides of a range that becomes a day or more, as on the 25 hour day the clocks go back", () => {
    // New York, 2026-11-01: 00:30 to a typed 23:45 is 24 h 15 m.
    const was = span("2026-11-01T04:30:00Z", "2026-11-02T03:00:00Z");
    const typed = editEntryRange({ ...rangeFields(was, NY), end: "23:45" }, was, NY);
    expect(typed).toMatchObject({ ok: true });
    expect(movedTimes(typed as { startAt: Date; endAt: Date }, was)).toEqual(range("2026-11-01T04:30:00Z", "2026-11-02T04:45:00Z"));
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
    [{ end: "08:00" }, "End time must be after start time. For an entry that runs past midnight, type its duration instead."],
    [{ end: "09:00" }, "End time must be after start time. For an entry that runs past midnight, type its duration instead."],
    [{ start: "11:00" }, "End time must be after start time. For an entry that runs past midnight, type its duration instead."],
    [{ start: "25:00" }, "Enter a start time like 09:00."],
    [{ end: "soon" }, "Enter an end time like 17:00."],
    [{ date: "2026-02-30" }, "Pick a date."],
    [{ date: "" }, "Pick a date."],
    [{ date: "1999-12-31" }, "Times must be between the years 2000 and 2099."],
  ])("rejects %j", (change, error) => {
    expect(edit(change)).toEqual({ ok: false, error });
  });
});

describe("editEntryRange re-derives the end's day on every edit (never assumes +1)", () => {
  const OVERNIGHT = { startedAt: at("2026-12-09T14:00:00Z"), endedAt: at("2026-12-10T13:00:00Z") };
  const overnight = rangeFields(OVERNIGHT, NY);
  const LONG = { startedAt: at("2026-12-09T14:00:00Z"), endedAt: at("2026-12-10T15:00:00Z") };
  const TWO_DAYS = { startedAt: at("2026-12-09T14:00:00Z"), endedAt: at("2026-12-11T15:00:00Z") };

  it.each([
    ["a 25 hour entry", LONG],
    ["a 49 hour entry", TWO_DAYS],
  ])("%s saved unchanged keeps its length", (_name, span) => {
    expect(editEntryRange(rangeFields(span, NY), span, NY)).toEqual({ ok: true, startAt: span.startedAt, endAt: span.endedAt });
  });

  it("a 25 hour entry with only its date changed is still 25 hours", () => {
    expect(editEntryRange({ ...rangeFields(LONG, NY), date: "2026-12-12" }, LONG, NY)).toEqual({
      ok: true,
      startAt: at("2026-12-12T14:00:00Z"),
      endAt: at("2026-12-13T15:00:00Z"),
    });
  });

  it("a 09:00 to 08:00 (+1) entry with the end set to 17:00 is 8 hours, not 32", () => {
    expect(overnight).toEqual({ date: "2026-12-09", start: "09:00", end: "08:00" });
    expect(editEntryRange({ ...overnight, end: "17:00" }, OVERNIGHT, NY)).toEqual({ ok: true, startAt: at("2026-12-09T14:00:00Z"), endAt: at("2026-12-09T22:00:00Z") });
  });

  it("a 22:00 to 01:00 (+1) entry with the end set to 23:00 is 1 hour, not 25", () => {
    const night = { startedAt: at("2026-12-10T03:00:00Z"), endedAt: at("2026-12-10T06:00:00Z") };
    expect(editEntryRange({ ...rangeFields(night, NY), end: "23:00" }, night, NY)).toEqual({ ok: true, startAt: night.startedAt, endAt: at("2026-12-10T04:00:00Z") });
  });

  it("an end typed before the start is an error even on an entry that was overnight", () => {
    expect(editEntryRange({ ...overnight, end: "07:00" }, OVERNIGHT, NY)).toEqual({
      ok: false,
      error: "End time must be after start time. For an entry that runs past midnight, type its duration instead.",
    });
  });

  it("an untouched overnight end keeps its day while the start moves and stays overnight", () => {
    expect(editEntryRange({ ...overnight, start: "10:00" }, OVERNIGHT, NY)).toEqual({ ok: true, startAt: at("2026-12-09T15:00:00Z"), endAt: OVERNIGHT.endedAt });
  });

  it("an untouched overnight end is refused when moving the start would stretch the entry to 24 hours or more", () => {
    const night = { startedAt: at("2026-12-10T03:00:00Z"), endedAt: at("2026-12-10T06:00:00Z") };
    const r = editEntryRange({ ...rangeFields(night, NY), start: "00:30" }, night, NY);
    expect(r).toEqual({ ok: false, error: "That would make the entry 24 hours or longer. Type its duration instead." });
  });

  it("a typed end that is not after the start stays an error whatever the entry's saved day offset", () => {
    expect(editEntryRange({ ...rangeFields(LONG, NY), end: "08:00" }, LONG, NY).ok).toBe(false);
  });

  it("a typed end on a 25 hour entry is read on the start's day", () => {
    expect(editEntryRange({ ...rangeFields(LONG, NY), end: "11:00" }, LONG, NY)).toEqual({ ok: true, startAt: LONG.startedAt, endAt: at("2026-12-09T16:00:00Z") });
  });

  it("editedEndOffset says how many days after the date the saved end falls, for the editor's +1 hint", () => {
    expect(editedEndOffset(overnight, OVERNIGHT, NY)).toBe(1);
    expect(editedEndOffset({ ...overnight, end: "17:00" }, OVERNIGHT, NY)).toBe(0);
    expect(editedEndOffset({ ...overnight, end: "07:00" }, OVERNIGHT, NY)).toBe(0);
    expect(editedEndOffset(rangeFields(LONG, NY), LONG, NY)).toBe(1);
    expect(editedEndOffset(rangeFields(TWO_DAYS, NY), TWO_DAYS, NY)).toBe(2);
  });
});
