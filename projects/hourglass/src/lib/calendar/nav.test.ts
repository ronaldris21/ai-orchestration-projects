import { describe, expect, it } from "vitest";
import { calendarHref, dateFieldLabel, monthStart, monthWeeks, parseCalendarParams, presetTarget, PRESETS, rangeLabel, shiftDate, visibleDates } from "./nav";

const NOW = new Date("2026-03-11T12:00:00Z");
const ctx = { now: NOW, timeZone: "UTC" };

describe("parseCalendarParams", () => {
  it("reads view and date", () => {
    expect(parseCalendarParams({ view: "day", date: "2026-02-03" }, ctx)).toEqual({ view: "day", date: "2026-02-03" });
    expect(parseCalendarParams({ view: "week", date: "2026-02-03" }, ctx)).toEqual({ view: "week", date: "2026-02-03" });
  });

  it("opens on the current week in the user's zone", () => {
    expect(parseCalendarParams({}, ctx)).toEqual({ view: "week", date: "2026-03-11" });
    expect(parseCalendarParams({}, { now: new Date("2026-03-11T23:30:00Z"), timeZone: "Asia/Tokyo" })).toEqual({ view: "week", date: "2026-03-12" });
  });

  it.each([
    [{ view: "month" }],
    [{ view: ["day", "week"] }],
    [{ view: "" }],
  ])("falls back to week for a view that is not day or week: %j", (params) => {
    expect(parseCalendarParams(params, ctx).view).toBe("week");
  });

  it.each([["2026-13-01"], ["2026-02-30"], ["tomorrow"], [""], ["1999-12-31"], ["2101-01-01"], [["2026-02-03", "2026-02-04"]], ["2026-2-3"]])(
    "falls back to today for a date that is not a real date in 2000 to 2100: %j",
    (date) => {
      expect(parseCalendarParams({ date }, ctx).date).toBe("2026-03-11");
    },
  );
});

describe("visibleDates", () => {
  it("lists the seven days of the week that contains the date, from the week start", () => {
    expect(visibleDates("week", "2026-03-11", 1)).toEqual(["2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14", "2026-03-15"]);
    expect(visibleDates("week", "2026-03-11", 0)[0]).toBe("2026-03-08");
    expect(visibleDates("week", "2026-03-15", 1)[0]).toBe("2026-03-09");
  });

  it("lists one day for the day view", () => {
    expect(visibleDates("day", "2026-03-11", 1)).toEqual(["2026-03-11"]);
  });
});

describe("shiftDate", () => {
  it("moves a week or a day", () => {
    expect(shiftDate("week", "2026-03-11", 1)).toBe("2026-03-18");
    expect(shiftDate("week", "2026-03-11", -1)).toBe("2026-03-04");
    expect(shiftDate("day", "2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDate("day", "2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("calendarHref", () => {
  it("writes the view and the date, and leaves the date out for Today", () => {
    expect(calendarHref("week", "2026-03-11")).toBe("/calendar?view=week&date=2026-03-11");
    expect(calendarHref("day")).toBe("/calendar?view=day");
  });
});

describe("rangeLabel", () => {
  it("names a week within one month", () => {
    expect(rangeLabel("week", "2026-03-11", 1)).toBe("Mar 9 – 15, 2026");
  });
  it("names a week across months and across years", () => {
    expect(rangeLabel("week", "2026-03-31", 1)).toBe("Mar 30 – Apr 5, 2026");
    expect(rangeLabel("week", "2026-12-31", 1)).toBe("Dec 28, 2026 – Jan 3, 2027");
  });
  it("names a day", () => {
    expect(rangeLabel("day", "2026-03-11", 1)).toBe("Wed, Mar 11, 2026");
  });
});

describe("calendarHref with a zoom level", () => {
  it("carries a slot that is not the default", () => {
    expect(calendarHref("day", "2026-03-11", 15)).toBe("/calendar?view=day&date=2026-03-11&zoom=15");
    expect(calendarHref("week", undefined, 60)).toBe("/calendar?view=week");
  });
});

describe("presets", () => {
  const today = "2026-03-11";

  it("names the view and date each preset shows", () => {
    expect(PRESETS.map((p) => presetTarget(p, today))).toEqual([{ view: "day" }, { view: "day", date: "2026-03-10" }, { view: "week" }, { view: "week", date: "2026-03-04" }]);
  });

  it("puts the preset's name in the date field, else the range", () => {
    expect(dateFieldLabel("day", today, today, 1)).toBe("Today");
    expect(dateFieldLabel("day", "2026-03-10", today, 1)).toBe("Yesterday");
    expect(dateFieldLabel("week", "2026-03-15", today, 1)).toBe("This week");
    expect(dateFieldLabel("week", "2026-03-02", today, 1)).toBe("Last week");
    expect(dateFieldLabel("week", "2026-02-25", today, 1)).toBe("Feb 23 – Mar 1, 2026");
    expect(dateFieldLabel("day", "2026-03-09", today, 1)).toBe("Mon, Mar 9, 2026");
  });
});

describe("months", () => {
  it("steps whole months across years", () => {
    expect(monthStart("2026-01-31", -1)).toBe("2025-12-01");
    expect(monthStart("2026-12-05", 1)).toBe("2027-01-01");
  });

  it("lays a month out in weeks from the week start, leaving other months' days empty", () => {
    const weeks = monthWeeks("2026-03-01", 1);
    expect(weeks).toHaveLength(6);
    expect(weeks[0]).toEqual([null, null, null, null, null, null, "2026-03-01"]);
    expect(weeks[5]).toEqual(["2026-03-30", "2026-03-31", null, null, null, null, null]);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
  });
});
