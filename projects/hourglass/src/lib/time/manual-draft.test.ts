import { describe, expect, it } from "vitest";
import { editManualDraft, manualDraftDayOffset, newManualDraft, planManualDraft, type ManualDraft, type ManualEdit } from "./manual-draft";

type Step = [ManualEdit["field"], string];

/** A form opened and typed into at `at`, in `timeZone`. */
function typed(at: string, steps: Step[], timeZone = "UTC", keptDate?: string): ManualDraft {
  const clock = { now: new Date(at), timeZone };
  return steps.reduce((draft, [field, value]) => editManualDraft(draft, { field, value }, clock), newManualDraft(clock, "0:00:00", keptDate));
}

const shown = ({ date, fields }: ManualDraft) => `${date} ${fields.start}-${fields.end} ${fields.duration}`;
const plan = (draft: ManualDraft, timeZone = "UTC") => planManualDraft(draft, { timeZone, overnightConfirmed: false });
const save = (start: string, end: string) => ({ kind: "save", startAt: new Date(start), endAt: new Date(end) });

const NOON = "2026-12-04T14:00:37Z";

describe("a duration alone means ending now", () => {
  it("moves the start back from now, and saves exactly what is shown", () => {
    const d = typed(NOON, [["duration", "1:30"]]);
    expect(shown(d)).toBe("2026-12-04 12:30-14:00 1:30");
    expect(plan(d)).toEqual(save("2026-12-04T12:30:00Z", "2026-12-04T14:00:00Z"));
  });

  it("follows the keystrokes of 90m, whatever the earlier ones meant", () => {
    const d = typed(NOON, [["duration", "9"], ["duration", "90"], ["duration", "90m"]]);
    expect(shown(d)).toBe("2026-12-04 12:30-14:00 90m");
  });

  it("is today and now in the user's time zone", () => {
    const d = typed(NOON, [["duration", "1h"]], "Pacific/Kiritimati");
    expect(shown(d)).toBe("2026-12-05 03:00-04:00 1h");
    expect(plan(d, "Pacific/Kiritimati")).toEqual(save("2026-12-04T13:00:00Z", "2026-12-04T14:00:00Z"));
  });

  it("keeps a duration's seconds and still ends on the current minute", () => {
    expect(plan(typed(NOON, [["duration", "0:00:45"]]))).toEqual(save("2026-12-04T13:59:15Z", "2026-12-04T14:00:00Z"));
  });

  it("starts yesterday when the duration is longer than the time since midnight, without asking", () => {
    const d = typed("2026-12-04T00:20:00Z", [["duration", "1:30"]]);
    expect(shown(d)).toBe("2026-12-03 22:50-00:20 1:30");
    expect(manualDraftDayOffset(d, "UTC")).toBe(1);
    expect(plan(d)).toEqual(save("2026-12-03T22:50:00Z", "2026-12-04T00:20:00Z"));
  });

  it("comes back to today when the duration gets shorter again", () => {
    const d = typed(NOON, [["duration", "90"], ["duration", "2h"]]);
    expect(shown(d)).toBe("2026-12-04 12:00-14:00 2h");
    expect(manualDraftDayOffset(d, "UTC")).toBe(0);
  });

  it("refuses a zero length", () => {
    expect(plan(typed(NOON, [["duration", "0"]]))).toEqual({ kind: "error", error: "The entry must be longer than zero." });
  });
});

describe("DST days (Europe/Berlin)", () => {
  const berlin = "Europe/Berlin";

  it("counts real time back over the spring gap", () => {
    const d = typed("2026-03-29T01:30:00Z", [["duration", "1:00"]], berlin);
    expect(shown(d)).toBe("2026-03-29 01:30-03:30 1:00");
    expect(plan(d, berlin)).toEqual(save("2026-03-29T00:30:00Z", "2026-03-29T01:30:00Z"));
  });

  it("saves the right instants in the repeated autumn hour, where the clock alone can't say which", () => {
    const d = typed("2026-10-25T01:30:00Z", [["duration", "0:45"]], berlin);
    expect(shown(d)).toBe("2026-10-25 02:45-02:30 0:45");
    expect(manualDraftDayOffset(d, berlin)).toBe(0);
    expect(plan(d, berlin)).toEqual(save("2026-10-25T00:45:00Z", "2026-10-25T01:30:00Z"));
  });

  it("crosses midnight and the gap together", () => {
    const d = typed("2026-03-29T02:00:00Z", [["duration", "5h"]], berlin);
    expect(shown(d)).toBe("2026-03-28 22:00-04:00 5h");
    expect(plan(d, berlin)).toEqual(save("2026-03-28T21:00:00Z", "2026-03-29T02:00:00Z"));
  });

  it("counts real time back from an end the user typed", () => {
    const d = typed("2026-03-29T12:00:00Z", [["end", "03:30"], ["duration", "2h"]], berlin);
    expect(shown(d)).toBe("2026-03-29 00:30-03:30 2h");
    expect(plan(d, berlin)).toEqual(save("2026-03-28T23:30:00Z", "2026-03-29T01:30:00Z"));
  });
});

describe("a start the user set wins", () => {
  it("ends at start plus duration", () => {
    const d = typed(NOON, [["start", "09:00"], ["duration", "1:30"]]);
    expect(shown(d)).toBe("2026-12-04 09:00-10:30 1:30");
    expect(plan(d)).toEqual(save("2026-12-04T09:00:00Z", "2026-12-04T10:30:00Z"));
  });

  it("keeps a duration typed first and moves the end", () => {
    expect(shown(typed(NOON, [["duration", "1:30"], ["start", "09:00"]]))).toBe("2026-12-04 09:00-10:30 1:30");
  });

  it("is not asked about when the duration runs past midnight", () => {
    expect(plan(typed(NOON, [["duration", "3h"], ["start", "22:00"]])).kind).toBe("save");
  });

  it("stays where it is when the duration is typed again, even in the future", () => {
    expect(shown(typed(NOON, [["start", "23:00"], ["duration", "0:30"]]))).toBe("2026-12-04 23:00-23:30 0:30");
  });
});

describe("an end the user set wins", () => {
  it("starts at end minus duration", () => {
    const d = typed(NOON, [["end", "12:00"], ["duration", "1:00"]]);
    expect(shown(d)).toBe("2026-12-04 11:00-12:00 1:00");
    expect(plan(d)).toEqual(save("2026-12-04T11:00:00Z", "2026-12-04T12:00:00Z"));
  });

  it("keeps a duration typed first and moves the start", () => {
    expect(shown(typed(NOON, [["duration", "1:00"], ["end", "12:00"]]))).toBe("2026-12-04 11:00-12:00 1:00");
  });

  it("reaches back into yesterday without asking", () => {
    const d = typed(NOON, [["duration", "1:30"], ["end", "00:20"]]);
    expect(shown(d)).toBe("2026-12-03 22:50-00:20 1:30");
    expect(plan(d)).toEqual(save("2026-12-03T22:50:00Z", "2026-12-04T00:20:00Z"));
  });

  it("is never replaced by an old value while it isn't a time", () => {
    expect(plan(typed(NOON, [["duration", "1:00"], ["end", "1x"]]))).toEqual({ kind: "error", error: "Enter an end time like 17:00." });
  });
});

describe("both clock fields set by the user", () => {
  const both: Step[] = [["start", "09:00"], ["end", "10:00"]];

  it("gives the duration", () => expect(shown(typed(NOON, both))).toBe("2026-12-04 09:00-10:00 1:00:00"));
  it("lets a typed duration move the end", () => expect(shown(typed(NOON, [...both, ["duration", "2h"]]))).toBe("2026-12-04 09:00-11:00 2h"));
  it("sets the duration again on the next clock edit", () => expect(shown(typed(NOON, [...both, ["duration", "2h"], ["start", "10:00"]]))).toBe("2026-12-04 10:00-11:00 1:00:00"));
  it("still asks about an end before the start", () => expect(plan(typed(NOON, [["start", "15:00"], ["end", "14:00"]])).kind).toBe("confirm-overnight"));
  it("sets the duration from a clock edit once a typed duration was cleared", () => expect(shown(typed(NOON, [["duration", ""], ["start", "09:00"]]))).toBe("2026-12-04 09:00-14:00 5:00:00"));
});

describe("a date the user picked wins", () => {
  it.each<[string, Step[]]>([
    ["before the duration", [["date", "2026-12-01"], ["duration", "1:30"]]],
    ["after the duration", [["duration", "1:30"], ["date", "2026-12-01"]]],
  ])("keeps it, picked %s", (_, steps) => {
    const d = typed(NOON, steps);
    expect(shown(d)).toBe("2026-12-01 12:30-14:00 1:30");
    expect(plan(d)).toEqual(save("2026-12-01T12:30:00Z", "2026-12-01T14:00:00Z"));
  });

  it("is the day the entry starts, when the duration runs past midnight", () => {
    const d = typed("2026-12-04T00:20:00Z", [["date", "2026-12-01"], ["duration", "1:30"]]);
    expect(shown(d)).toBe("2026-12-01 22:50-00:20 1:30");
    expect(manualDraftDayOffset(d, "UTC")).toBe(1);
    expect(plan(d)).toEqual(save("2026-12-01T22:50:00Z", "2026-12-02T00:20:00Z"));
  });

  it("is kept for the next entry", () => {
    expect(shown(typed(NOON, [["duration", "1h"]], "UTC", "2026-12-01"))).toBe("2026-12-01 13:00-14:00 1h");
  });

  it("is left as typed while it isn't a date yet", () => {
    const d = typed(NOON, [["duration", "1h"], ["date", "0002-12-01"]]);
    expect(d.date).toBe("0002-12-01");
    expect(plan(d)).toEqual({ kind: "error", error: "Pick a date." });
  });
});

describe("a date or start the bar worked out itself is not the user's", () => {
  it("still ends now when today was picked and an earlier keystroke moved the date", () => {
    const d = typed(NOON, [["date", "2026-12-04"], ["duration", "9"], ["duration", "90"], ["duration", "90m"]]);
    expect(shown(d)).toBe("2026-12-04 12:30-14:00 90m");
  });

  it("goes back to now and today when the duration is emptied", () => {
    expect(shown(typed("2026-12-04T08:00:00Z", [["duration", "9"], ["duration", ""]]))).toBe("2026-12-04 08:00-08:00 ");
  });

  it("keeps the end and date the user set when the duration is emptied", () => {
    expect(shown(typed(NOON, [["date", "2026-12-01"], ["end", "12:00"], ["duration", "1h"], ["duration", ""]]))).toBe("2026-12-01 14:00-12:00 ");
  });
});
