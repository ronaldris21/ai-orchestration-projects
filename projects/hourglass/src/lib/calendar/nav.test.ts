import { describe, expect, it } from "vitest";
import { activePreset, calendarHref, parseCalendarParams, parseSlot, presets, rangeLabel, shiftDate, visibleDates } from "./nav";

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

describe("zoom in the URL", () => {
  it("reads the six steps and falls back to 60 minutes for anything else", () => {
    expect(["5", "10", "15", "30", "60", "120"].map(parseSlot)).toEqual([5, 10, 15, 30, 60, 120]);
    expect([null, undefined, "", "45", "5.0", "-5"].map(parseSlot)).toEqual([60, 60, 60, 60, 60, 60]);
  });

  it("is kept in links unless it is the default", () => {
    expect(calendarHref("week", "2026-03-11", 15)).toBe("/calendar?view=week&date=2026-03-11&zoom=15");
    expect(calendarHref("week", "2026-03-11", 60)).toBe("/calendar?view=week&date=2026-03-11");
  });
});

describe("date picker presets", () => {
  it("lists Today, Yesterday, This week and Last week from the user's today", () => {
    expect(presets("2026-03-09").map((p) => [p.name, p.view, p.date])).toEqual([
      ["Today", "day", "2026-03-09"],
      ["Yesterday", "day", "2026-03-08"],
      ["This week", "week", "2026-03-09"],
      ["Last week", "week", "2026-03-02"],
    ]);
  });

  it("names what is on screen: a day by its date, a week by any of its days", () => {
    expect(activePreset("day", "2026-03-10", "2026-03-11", 1)?.name).toBe("Yesterday");
    expect(activePreset("week", "2026-03-15", "2026-03-11", 1)?.name).toBe("This week");
    expect(activePreset("week", "2026-03-04", "2026-03-11", 1)?.name).toBe("Last week");
    expect(activePreset("day", "2026-03-04", "2026-03-11", 1)).toBeUndefined();
  });
});
