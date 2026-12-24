import { describe, expect, it } from "vitest";
import { placeStart, planCellEdit } from "@/lib/timesheet/cells";
import { editEntryDuration, editEntryRange, editStartTime, rangeFields, type EntrySpan, type RangeFields } from "./entry-edit";
import { editManualDraft, manualDraftDate, manualDraftDayOffset, newManualDraft, planManualDraft, type ManualDraft, type ManualEdit } from "./manual-draft";
import { occurrenceNotes, wallInstants } from "./wall-time";

const NY = "America/New_York";
const BERLIN = "Europe/Berlin"; // east of UTC: a doubled hour must still take the first occurrence
const SYDNEY = "Australia/Sydney";
const LORD_HOWE = "Australia/Lord_Howe"; // moves its clocks by half an hour
const BOGOTA = "America/Bogota"; // never moves them

type Step = [ManualEdit["field"], string];

function typed(timeZone: string, steps: Step[], now = "2026-12-24T15:00:00Z"): ManualDraft {
  const clock = { now: new Date(now), timeZone };
  return steps.reduce((draft, [field, value]) => editManualDraft(draft, { field, value }, clock), newManualDraft(clock, "0:00:00"));
}

const plan = (draft: ManualDraft, timeZone: string) => planManualDraft(draft, { timeZone, overnightConfirmed: false });
const iso = (at: Date) => at.toISOString().replace(":00.000Z", "Z");
const shown = (d: ManualDraft, timeZone: string) => `${manualDraftDate(d, timeZone)} ${d.fields.start}-${d.fields.end} ${d.fields.duration}`;
function saved(draft: ManualDraft, timeZone: string): string {
  const p = planManualDraft(draft, { timeZone, overnightConfirmed: true });
  return p.kind === "save" ? `${iso(p.startAt)} ${iso(p.endAt)}` : p.kind === "error" ? p.error : p.kind;
}

describe("a typed start and end are saved as typed, the duration is the elapsed time", () => {
  it.each([
    ["spring, over the change", NY, "2026-03-08", "01:00", "04:00", "2:00:00", "2026-03-08T06:00Z 2026-03-08T08:00Z"],
    ["autumn, over the change", NY, "2026-11-01", "00:30", "03:00", "3:30:00", "2026-11-01T04:30Z 2026-11-01T08:00Z"],
    ["over midnight into the autumn change", NY, "2026-10-31", "23:00", "03:00", "5:00:00", "2026-11-01T03:00Z 2026-11-01T08:00Z"],
    ["over midnight into the spring change", NY, "2026-03-07", "23:00", "03:00", "3:00:00", "2026-03-08T04:00Z 2026-03-08T07:00Z"],
    ["doubled hour, start takes the first", NY, "2026-11-01", "01:30", "02:30", "2:00:00", "2026-11-01T05:30Z 2026-11-01T07:30Z"],
    ["doubled hour, end is the first after the start", NY, "2026-11-01", "01:30", "01:10", "0:40:00", "2026-11-01T05:30Z 2026-11-01T06:10Z"],
    ["doubled hour east of UTC", BERLIN, "2026-10-25", "02:30", "03:30", "2:00:00", "2026-10-25T00:30Z 2026-10-25T02:30Z"],
    ["southern spring", SYDNEY, "2026-10-04", "01:00", "04:00", "2:00:00", "2026-10-03T15:00Z 2026-10-03T17:00Z"],
    ["southern autumn", SYDNEY, "2026-04-05", "01:00", "04:00", "4:00:00", "2026-04-04T14:00Z 2026-04-04T18:00Z"],
    ["half-hour spring", LORD_HOWE, "2026-10-04", "01:00", "04:00", "2:30:00", "2026-10-03T14:30Z 2026-10-03T17:00Z"],
    ["half-hour autumn", LORD_HOWE, "2026-04-05", "01:00", "04:00", "3:30:00", "2026-04-04T14:00Z 2026-04-04T17:30Z"],
    ["no changes", BOGOTA, "2026-03-08", "01:00", "04:00", "3:00:00", "2026-03-08T06:00Z 2026-03-08T09:00Z"],
  ])("%s", (_, zone, date, start, end, duration, instants) => {
    const d = typed(zone, [["date", date], ["start", start], ["end", end]]);
    expect(shown(d, zone)).toBe(`${date} ${start}-${end} ${duration}`);
    expect(saved(d, zone)).toBe(instants);
  });

  it("works whichever of date, start and end is typed first", () => {
    expect(saved(typed(NY, [["start", "01:00"], ["end", "04:00"], ["date", "2026-03-08"]]), NY)).toBe("2026-03-08T06:00Z 2026-03-08T08:00Z");
  });

  it("saves nothing for equal clocks the user did not both type, even in the repeated hour", () => {
    const repeated = "2026-11-01T06:30:00Z"; // 01:30, the second time
    for (const steps of [[], [["date", "2026-11-01"]], [["start", "01:30"]]] as Step[][]) {
      const d = typed(NY, steps, repeated);
      expect(d.fields.duration).toBe("0:00:00");
      expect(plan(d, NY)).toEqual({ kind: "error", error: "The entry must be longer than zero." });
    }
    expect(typed(NY, [["start", "01:30"], ["end", "01:30"]], repeated).fields.duration).toBe("1:00:00");
  });

  it("asks about an end on the next day, but not about one in the second occurrence", () => {
    expect(plan(typed(NY, [["date", "2026-10-31"], ["start", "23:00"], ["end", "03:00"]]), NY)).toEqual({ kind: "confirm-overnight", seconds: 5 * 3600 });
    expect(plan(typed(NY, [["date", "2026-11-01"], ["start", "01:30"], ["end", "01:10"]]), NY).kind).toBe("save");
    expect(manualDraftDayOffset(typed(NY, [["date", "2026-03-08"], ["start", "01:00"], ["end", "00:00"]]), NY)).toBe(1);
  });

  it.each([
    ["start", NY, "2026-03-08", "02:30", "04:00", "02:30 does not exist on this day: clocks jump from 02:00 to 03:00"],
    ["end", NY, "2026-03-08", "01:00", "02:30", "02:30 does not exist on this day: clocks jump from 02:00 to 03:00"],
    ["end", LORD_HOWE, "2026-10-04", "01:00", "02:15", "02:15 does not exist on this day: clocks jump from 02:00 to 02:30"],
    ["start", SYDNEY, "2026-10-04", "02:00", "04:00", "02:00 does not exist on this day: clocks jump from 02:00 to 03:00"],
  ])("refuses a missing %s in %s", (field, zone, date, start, end, error) => {
    const d = typed(zone, [["date", date], ["start", start], ["end", end]]);
    expect(plan(d, zone)).toEqual({ kind: "error", error, field });
    expect([d.fields.start, d.fields.end]).toEqual([start, end]);
  });
});

describe("a typed duration is saved exactly, the clocks follow", () => {
  it.each([
    ["spring, from a start", NY, [["date", "2026-03-08"], ["start", "01:00"], ["duration", "3:00"]], "2026-03-08 01:00-05:00 3:00", "2026-03-08T06:00Z 2026-03-08T09:00Z"],
    ["autumn, from a start", NY, [["date", "2026-11-01"], ["start", "00:30"], ["duration", "3:00"]], "2026-11-01 00:30-02:30 3:00", "2026-11-01T04:30Z 2026-11-01T07:30Z"],
    ["spring, back from an end", NY, [["date", "2026-03-08"], ["end", "04:00"], ["duration", "2:00"]], "2026-03-08 01:00-04:00 2:00", "2026-03-08T06:00Z 2026-03-08T08:00Z"],
    ["autumn, back from a doubled end", BERLIN, [["date", "2026-10-25"], ["end", "02:30"], ["duration", "1:00"]], "2026-10-25 01:30-02:30 1:00", "2026-10-24T23:30Z 2026-10-25T00:30Z"],
    ["a duration alone on a picked spring day", NY, [["date", "2026-03-08"], ["duration", "9:30"]], "2026-03-08 00:00-10:30 9:30", "2026-03-08T05:00Z 2026-03-08T14:30Z"],
    ["an end and a duration that cannot start on the picked day show the day that is saved", NY, [["date", "2026-03-08"], ["end", "10:00"], ["duration", "9:30"]], "2026-03-07 23:30-10:00 9:30", "2026-03-08T04:30Z 2026-03-08T14:00Z"],
    ["a duration alone on a picked autumn day", NY, [["date", "2026-11-01"], ["duration", "10:30"]], "2026-11-01 00:30-10:00 10:30", "2026-11-01T04:30Z 2026-11-01T15:00Z"],
  ] as [string, string, Step[], string, string][])("%s", (_, zone, steps, text, instants) => {
    const d = typed(zone, steps);
    expect(shown(d, zone)).toBe(text);
    expect(saved(d, zone)).toBe(instants);
  });

  it("keeps the picked day while the duration is still being typed", () => {
    const d = typed(NY, [["date", "2026-03-08"], ["duration", "9"], ["duration", "9:3"], ["duration", "9:30"]]);
    expect(shown(d, NY)).toBe("2026-03-08 00:00-10:30 9:30");
  });

  it("refuses an end typed in the missing hour rather than keeping an older start", () => {
    const d = typed(NY, [["date", "2026-03-08"], ["duration", "1:00"], ["end", "02:30"]]);
    expect(plan(d, NY)).toMatchObject({ kind: "error", field: "end" });
  });
});

const span = (start: string, end: string): EntrySpan => ({ startedAt: new Date(start), endedAt: new Date(end) });
type Edit = Partial<RangeFields>;
function edited(original: EntrySpan, edit: Edit, zone: string): string {
  const r = editEntryRange({ ...rangeFields(original, zone), ...edit }, original, zone);
  return r.ok ? `${iso(r.startAt)} ${iso(r.endAt)}` : r.error;
}

/** The entry's row and the calendar's dialog both save through these. */
describe("editing an existing entry", () => {
  const winter = span("2026-02-02T14:00Z", "2026-02-02T15:00Z");

  it.each([
    ["spring, both clocks typed", winter, { date: "2026-03-08", start: "01:00", end: "04:00" }, "2026-03-08T06:00Z 2026-03-08T08:00Z"],
    ["autumn, both clocks typed", winter, { date: "2026-11-01", start: "00:30", end: "03:00" }, "2026-11-01T04:30Z 2026-11-01T08:00Z"],
    ["autumn, 01:30 to 01:10", winter, { date: "2026-11-01", start: "01:30", end: "01:10" }, "2026-11-01T05:30Z 2026-11-01T06:10Z"],
    ["spring, only the date changes", winter, { date: "2026-03-08" }, "2026-03-08T13:00Z 2026-03-08T14:00Z"],
    ["spring, a missing start", winter, { date: "2026-03-08", start: "02:30" }, "02:30 does not exist on this day: clocks jump from 02:00 to 03:00"],
  ] as [string, EntrySpan, Edit, string][])("%s", (_, original, edit, result) => expect(edited(original, edit, NY)).toBe(result));

  const second = span("2026-11-01T06:10Z", "2026-11-01T06:40Z"); // 01:10 to 01:40, both the second time

  it.each<[string, Edit, string]>([
    ["nothing", {}, "2026-11-01T06:10Z 2026-11-01T06:40Z"],
    ["the end", { end: "02:30" }, "2026-11-01T06:10Z 2026-11-01T07:30Z"],
    ["the start", { start: "00:50" }, "2026-11-01T04:50Z 2026-11-01T06:40Z"],
    ["an end that reads earlier", { end: "01:20" }, "2026-11-01T06:10Z 2026-11-01T06:20Z"],
  ])("keeps the second occurrence of a time left alone, changing %s", (_, edit, result) => expect(edited(second, edit, NY)).toBe(result));

  it.each([
    ["spring", "2026-03-08T06:00Z", "2026-03-08T09:00Z"],
    ["autumn", "2026-11-01T05:30Z", "2026-11-01T08:30Z"],
  ])("moves the end by a typed duration, %s", (_, start, end) => {
    expect(editEntryDuration(span(start, start), "3:00")).toEqual({ ok: true, startAt: new Date(start), endAt: new Date(end) });
  });
});

describe("the running timer's start", () => {
  const running = new Date("2026-11-01T06:30:00Z"); // 01:30, the second time
  const start = (value: string) => editStartTime(value, running, NY);

  it.each([
    ["spring", "2026-03-08T01:30:00", "2026-03-08T06:30Z"],
    ["autumn takes the first", "2026-11-01T01:15:00", "2026-11-01T05:15Z"],
    ["left alone keeps its instant", "2026-11-01T01:30:00", "2026-11-01T06:30Z"],
  ])("%s", (_, value, at) => expect(start(value)).toEqual({ ok: true, startAt: new Date(at) }));

  it("refuses a missing time", () => {
    expect(start("2026-03-08T02:30")).toEqual({ ok: false, error: "02:30 does not exist on this day: clocks jump from 02:00 to 03:00" });
    expect(start("nonsense")).toEqual({ ok: false, error: "Enter a date and time." });
  });
});

describe("which occurrence was used", () => {
  it("names the first or the second, and says nothing about other times", () => {
    const both = wallInstants("2026-11-01", "01:30", NY);
    expect(occurrenceNotes([...both, new Date("2026-11-01T12:00Z")], NY)).toEqual([
      "01:30 happens twice on this day: using the first, before the clocks go back",
      "01:30 happens twice on this day: using the second, after the clocks go back",
    ]);
  });
});

describe("a timesheet cell holds exactly the typed duration", () => {
  it.each([["2026-03-08"], ["2026-11-01"]])("on %s", (date) => {
    const format = { duration: (s: number) => `${s}` };
    expect(planCellEdit([], "20", format)).toEqual({ kind: "create", seconds: 20 * 3600 });
    const startAt = placeStart(date, [], NY);
    expect(startAt).toEqual(wallInstants(date, "09:00", NY)[0]);
  });
});
