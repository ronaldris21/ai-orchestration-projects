import { describe, expect, it } from "vitest";
import { summaryPresets } from "@/lib/reports/ranges";
import { createFormatter } from "./formatter";
import { DURATION_FORMATS } from "@/config/preferences";
import { DATE_FORMATS, DEFAULT_PREFERENCES, TIME_FORMATS, type DisplayPrefs } from "./preferences";

const NY = "America/New_York";
const d = (iso: string) => new Date(iso);
const make = (prefs: Partial<DisplayPrefs> = {}) => createFormatter({ ...DEFAULT_PREFERENCES, timeZone: NY, ...prefs });
const saturday = d("2026-12-05T15:00:00Z");
const tuesdayOnePm = d("2026-12-01T18:00:00Z");

const DATES = {
  "MM/DD/YYYY": { day: "Tue, Dec 1", week: "Nov 16 – Nov 22", oldWeek: "Dec 22 – Dec 28, 2025", plain: "Dec 1", withYear: "Dec 1, 2026" },
  "DD/MM/YYYY": { day: "Tue, 1 Dec", week: "16 Nov – 22 Nov", oldWeek: "22 Dec – 28 Dec 2025", plain: "1 Dec", withYear: "1 Dec 2026" },
  "YYYY-MM-DD": { day: "Tue, 2026-12-01", week: "2026-11-16 – 2026-11-22", oldWeek: "2025-12-22 – 2025-12-28", plain: "2026-12-01", withYear: "2026-12-01" },
} as const;
const TIMES = { "12h": "1:00 PM", "24h": "13:00" } as const;
const DURATIONS = { full: "1:30:05", compact: "1:30", decimal: "1.50" } as const;

const combinations = DATE_FORMATS.flatMap((dateFormat) => TIME_FORMATS.flatMap((timeFormat) => DURATION_FORMATS.map((durationFormat) => ({ dateFormat, timeFormat, durationFormat }))));

describe("createFormatter, every combination of date, time and duration format", () => {
  it.each(combinations)("$dateFormat $timeFormat $durationFormat", (prefs) => {
    const fmt = make(prefs);
    expect(fmt.dayLabel(tuesdayOnePm, saturday)).toBe(DATES[prefs.dateFormat].day);
    expect(fmt.time(tuesdayOnePm)).toBe(TIMES[prefs.timeFormat]);
    expect(fmt.duration(5405)).toBe(DURATIONS[prefs.durationFormat]);
    expect(fmt.durationExact(5405)).toBe("1:30:05");
  });
});

describe.each(DATE_FORMATS)("date labels in %s", (dateFormat) => {
  const fmt = make({ dateFormat });
  const want = DATES[dateFormat];

  it("formats a civil date, with and without the year", () => {
    expect(fmt.date("2026-12-01")).toBe(want.plain);
    expect(fmt.date("2026-12-01", { year: true })).toBe(want.withYear);
    expect(fmt.date("2026-12-01", { weekday: true })).toBe(want.day);
    expect(fmt.weekday("2026-12-01")).toBe("Tuesday");
  });

  it("has a short form without the year for chart axes", () => {
    expect(fmt.axisDate("2026-12-01")).toBe({ "MM/DD/YYYY": "Dec 1", "DD/MM/YYYY": "1 Dec", "YYYY-MM-DD": "12-01" }[dateFormat]);
  });

  it("names Today and Yesterday in words", () => {
    expect(fmt.dayLabel(d("2026-12-05T13:00:00Z"), saturday)).toBe("Today");
    expect(fmt.dayLabel(d("2026-12-04T13:00:00Z"), saturday)).toBe("Yesterday");
  });

  it("dates a range, adding the year when it isn't this year", () => {
    expect(fmt.dateRange("2026-11-16", "2026-11-22", saturday)).toBe(want.week);
    expect(fmt.dateRange("2025-12-22", "2025-12-28", saturday)).toBe(want.oldWeek);
  });

  it("labels an older week with its range", () => {
    expect(fmt.weekLabel("2026-11-16", saturday)).toBe(want.week);
  });
});

describe("the defaults read as they did before preferences existed", () => {
  const fmt = make();

  it.each([
    ["time range", () => fmt.timeRange(d("2026-12-05T18:00:00Z"), d("2026-12-05T19:30:00Z")).text, "1:00 PM – 2:30 PM"],
    ["day heading", () => fmt.dayLabel(d("2025-12-05T18:00:00Z"), saturday), "Fri, Dec 5"],
    ["old range", () => fmt.dateRange("2025-12-01", "2025-12-07", saturday), "Dec 1 – Dec 7, 2025"],
    ["week across New Year", () => fmt.weekLabel("2025-12-29", saturday), "Dec 29 – Jan 4"],
    ["span over two days", () => fmt.span(d("2026-12-05T18:00:00Z"), d("2026-12-06T07:00:00Z")), "Dec 5, 1:00 PM – Dec 6, 2:00 AM"],
    ["span in one day", () => fmt.span(d("2026-12-05T18:00:00Z"), d("2026-12-05T19:00:00Z")), "1:00 PM – 2:00 PM"],
    ["duration", () => fmt.duration(5405), "1:30:05"],
  ])("%s", (_name, format, expected) => {
    expect(format()).toBe(expected);
  });

  it("writes a span in the chosen date and time formats", () => {
    const chosen = make({ dateFormat: "YYYY-MM-DD", timeFormat: "24h" });
    expect(chosen.span(d("2026-12-05T18:00:00Z"), d("2026-12-06T07:00:00Z"))).toBe("2026-12-05, 13:00 – 2026-12-06, 02:00");
  });

  it("formats civil dates the same whatever the zone's offset", () => {
    for (const timeZone of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) expect(make({ timeZone }).dateRange("2026-11-09", "2026-11-22", saturday)).toBe("Nov 9 – Nov 22");
  });
});

describe("timeRange", () => {
  it("counts the local days an entry runs past midnight", () => {
    const fmt = make();
    expect(fmt.timeRange(d("2026-12-05T03:00:00Z"), d("2026-12-05T06:00:00Z"))).toEqual({ text: "10:00 PM – 1:00 AM", extraDays: 1 });
    expect(make({ timeZone: "UTC" }).timeRange(d("2026-12-05T03:00:00Z"), d("2026-12-05T06:00:00Z")).extraDays).toBe(0);
    expect(fmt.timeRange(d("2026-12-01T12:00:00Z"), d("2026-12-03T12:00:00Z")).extraDays).toBe(2);
  });
});

describe("week start", () => {
  // Sunday 2026-11-01 13:00 in New York, the day the clocks go back.
  const sunday = d("2026-11-01T18:00:00Z");

  it.each([
    ["monday", 1, "2026-10-26", "2026-10-19"],
    ["sunday", 0, "2026-11-01", "2026-10-25"],
    ["saturday", 6, "2026-10-31", "2026-10-24"],
  ] as const)("%s: This week and Last week start where they should", (weekStart, startsOn, thisWeek, lastWeek) => {
    const fmt = make({ weekStart });
    expect(fmt.weekStartsOn).toBe(startsOn);
    expect(fmt.weekLabel(thisWeek, sunday)).toBe("This week");
    expect(fmt.weekLabel(lastWeek, sunday)).toBe("Last week");
  });

  it("feeds the summary report's This week preset", () => {
    const thisWeek = summaryPresets({ now: sunday, timeZone: NY, weekStartsOn: make({ weekStart: "saturday" }).weekStartsOn }).find((p) => p.name === "thisWeek");
    expect(thisWeek).toMatchObject({ from: "2026-10-31", to: "2026-11-06" });
  });
});

describe("dayLabel judges both days in the user's zone", () => {
  it.each([
    ["previous local day", "2026-12-04T23:59:59Z", "UTC", "Yesterday"],
    ["two days ago", "2026-12-03T12:00:00Z", "UTC", "Thu, Dec 3"],
    ["future day", "2026-12-07T12:00:00Z", "UTC", "Mon, Dec 7"],
    ["last year", "2025-12-05T12:00:00Z", "UTC", "Fri, Dec 5"],
    ["leap day", "2028-02-29T12:00:00Z", "UTC", "Tue, Feb 29"],
    ["local day differs from UTC day", "2026-12-05T03:00:00Z", NY, "Yesterday"],
    ["Kolkata: 19:00Z is already tomorrow's date", "2026-12-05T19:00:00Z", "Asia/Kolkata", "Sun, Dec 6"],
  ])("%s", (_name, iso, timeZone, expected) => {
    expect(make({ timeZone }).dayLabel(d(iso), saturday)).toBe(expected);
  });

  it("'now' is judged in the zone as well", () => {
    const late = d("2026-12-05T23:30:00Z"); // Saturday in New York, Sunday in Kolkata
    expect(make().dayLabel(d("2026-12-05T10:00:00Z"), late)).toBe("Today");
    expect(make({ timeZone: "Asia/Kolkata" }).dayLabel(d("2026-12-05T10:00:00Z"), late)).toBe("Yesterday");
  });
});
