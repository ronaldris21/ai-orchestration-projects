import { describe, expect, it } from "vitest";
import {
  addDays,
  dayLabel,
  dayRange,
  localDate,
  RANGE_PRESET_NAMES,
  rangePreset,
  startOfLocalDay,
  weekRange,
  type RangePresetName,
  type WeekStart,
} from "./zone";

const iso = (r: { start: Date; end: Date }) => [r.start.toISOString(), r.end.toISOString()];
const hours = (r: { start: Date; end: Date }) => (r.end.getTime() - r.start.getTime()) / 3_600_000;
const d = (s: string) => new Date(s);

describe("localDate", () => {
  const cases: [string, string, string][] = [
    ["2026-12-05T03:30:00Z", "UTC", "2026-12-05"],
    ["2026-12-05T03:30:00Z", "America/New_York", "2026-12-04"], // 22:30 the day before
    ["2026-12-05T03:30:00Z", "Asia/Kolkata", "2026-12-05"], // 09:00
    ["2026-12-05T19:00:00Z", "Asia/Kolkata", "2026-12-06"], // 00:30 next day
    ["2026-12-05T11:00:00Z", "Pacific/Chatham", "2026-12-06"], // +13:45 in DST → 00:45
    ["2026-12-05T10:00:00Z", "Pacific/Chatham", "2026-12-05"], // 23:45
    ["2026-12-05T10:30:00Z", "Pacific/Kiritimati", "2026-12-06"], // +14
    ["2026-12-05T10:30:00Z", "Pacific/Pago_Pago", "2026-12-04"], // -11
  ];
  it.each(cases)("%s in %s → %s", (instant, tz, expected) => {
    expect(localDate(d(instant), tz)).toBe(expected);
  });

  it("does not depend on the server time zone: same instant, different answers per zone", () => {
    const instant = d("2026-06-30T23:30:00Z");
    expect(localDate(instant, "UTC")).toBe("2026-06-30");
    expect(localDate(instant, "Europe/Madrid")).toBe("2026-07-01");
  });

  it("rejects an unknown time zone", () => {
    expect(() => localDate(d("2026-01-01T00:00:00Z"), "Mars/Olympus")).toThrow(RangeError);
  });
});

describe("startOfLocalDay / dayRange: DST and odd offsets", () => {
  const cases: [string, string, string, string, number][] = [
    // label, instant inside the day, tz, expected start, expected length in hours
    ["NY spring forward 2026-03-08 is 23h", "2026-03-08T15:00:00Z", "America/New_York", "2026-03-08T05:00:00.000Z", 23],
    ["NY fall back 2026-11-01 is 25h", "2026-11-01T15:00:00Z", "America/New_York", "2026-11-01T04:00:00.000Z", 25],
    ["NY ordinary day is 24h", "2026-03-09T15:00:00Z", "America/New_York", "2026-03-09T04:00:00.000Z", 24],
    ["Europe/London spring forward 2026-03-29 is 23h", "2026-03-29T12:00:00Z", "Europe/London", "2026-03-29T00:00:00.000Z", 23],
    ["Europe/Berlin fall back 2026-10-25 is 25h", "2026-10-25T12:00:00Z", "Europe/Berlin", "2026-10-24T22:00:00.000Z", 25],
    ["Sydney spring forward 2026-10-04 is 23h", "2026-10-04T05:00:00Z", "Australia/Sydney", "2026-10-03T14:00:00.000Z", 23],
    ["Kolkata +5:30 day starts 18:30Z the day before", "2026-12-05T10:00:00Z", "Asia/Kolkata", "2026-12-04T18:30:00.000Z", 24],
    ["Chatham +13:45 (DST) day starts 10:15Z the day before", "2026-12-05T00:00:00Z", "Pacific/Chatham", "2026-12-04T10:15:00.000Z", 24],
    ["Chatham +12:45 (winter) day starts 11:15Z the day before", "2026-07-05T00:00:00Z", "Pacific/Chatham", "2026-07-04T11:15:00.000Z", 24],
    ["UTC", "2026-12-05T12:00:00Z", "UTC", "2026-12-05T00:00:00.000Z", 24],
    ["Lord Howe has a 30 min DST shift: 2026-10-04 is 23.5h", "2026-10-04T02:00:00Z", "Australia/Lord_Howe", "2026-10-03T13:30:00.000Z", 23.5],
    // Midnight itself does not exist: the day starts at 01:00 local
    ["Havana spring forward skips 00:00, day starts 01:00 CDT", "2026-03-08T12:00:00Z", "America/Havana", "2026-03-08T05:00:00.000Z", 23],
  ];
  it.each(cases)("%s", (_label, instant, tz, start, len) => {
    const r = dayRange(d(instant), tz);
    expect(r.start.toISOString()).toBe(start);
    expect(hours(r)).toBe(len);
  });

  it("an instant exactly at local midnight belongs to the new day; one ms earlier to the old", () => {
    const midnight = startOfLocalDay("2026-12-05", "America/New_York"); // 05:00Z
    expect(localDate(midnight, "America/New_York")).toBe("2026-12-05");
    expect(localDate(new Date(midnight.getTime() - 1), "America/New_York")).toBe("2026-12-04");
  });

  it("ambiguous midnight (Havana fall back 2026-11-01 repeats 00:00–01:00) uses the first one", () => {
    expect(startOfLocalDay("2026-11-01", "America/Havana").toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(hours(dayRange(d("2026-11-01T12:00:00Z"), "America/Havana"))).toBe(25);
  });
});

describe("weekRange", () => {
  // 2026-12-05 is a Saturday. Monday week: Nov 30 → Dec 7. Sunday week: Nov 29 → Dec 6.
  const cases: [string, WeekStart, string, string, string][] = [
    ["Saturday, Monday start", 1, "2026-12-05T15:00:00Z", "UTC", "2026-11-30T00:00:00.000Z"],
    ["Saturday, Sunday start", 0, "2026-12-05T15:00:00Z", "UTC", "2026-11-29T00:00:00.000Z"],
    ["Monday itself, Monday start", 1, "2026-11-30T00:00:00Z", "UTC", "2026-11-30T00:00:00.000Z"],
    ["Sunday, Monday start belongs to the week before", 1, "2026-12-06T12:00:00Z", "UTC", "2026-11-30T00:00:00.000Z"],
    ["Sunday, Sunday start begins a new week", 0, "2026-12-06T12:00:00Z", "UTC", "2026-12-06T00:00:00.000Z"],
    ["Saturday start (6)", 6, "2026-12-05T15:00:00Z", "UTC", "2026-12-05T00:00:00.000Z"],
  ];
  it.each(cases)("%s", (_l, weekStartsOn, instant, timeZone, start) => {
    const r = weekRange(d(instant), { timeZone, weekStartsOn });
    expect(r.start.toISOString()).toBe(start);
    expect(hours(r)).toBe(168);
  });

  it("uses the local date: Sunday 23:30 in New York is already Monday in UTC", () => {
    const instant = d("2026-12-07T04:30:00Z"); // Sun Dec 6 23:30 EST
    expect(iso(weekRange(instant, { timeZone: "America/New_York", weekStartsOn: 1 }))).toEqual([
      "2026-11-30T05:00:00.000Z",
      "2026-12-07T05:00:00.000Z",
    ]);
    expect(iso(weekRange(instant, { timeZone: "UTC", weekStartsOn: 1 }))).toEqual([
      "2026-12-07T00:00:00.000Z",
      "2026-12-14T00:00:00.000Z",
    ]);
  });

  it("the DST-change week is 167h (spring) or 169h (fall)", () => {
    const ny = (instant: string) => weekRange(d(instant), { timeZone: "America/New_York", weekStartsOn: 0 });
    expect(hours(ny("2026-03-08T12:00:00Z"))).toBe(167);
    expect(hours(ny("2026-11-01T12:00:00Z"))).toBe(169);
  });

  it("works with a +5:30 and a +12:45 zone", () => {
    expect(iso(weekRange(d("2026-12-05T10:00:00Z"), { timeZone: "Asia/Kolkata", weekStartsOn: 1 }))).toEqual([
      "2026-11-29T18:30:00.000Z",
      "2026-12-06T18:30:00.000Z",
    ]);
    expect(iso(weekRange(d("2026-07-05T00:00:00Z"), { timeZone: "Pacific/Chatham", weekStartsOn: 1 }))).toEqual([
      "2026-06-28T11:15:00.000Z",
      "2026-07-05T11:15:00.000Z",
    ]);
  });

  it("crosses a year boundary", () => {
    expect(iso(weekRange(d("2027-01-01T12:00:00Z"), { timeZone: "UTC", weekStartsOn: 1 }))).toEqual([
      "2026-12-28T00:00:00.000Z",
      "2027-01-04T00:00:00.000Z",
    ]);
  });
});

describe("rangePreset", () => {
  const base = { timeZone: "UTC", weekStartsOn: 1 as WeekStart };
  // Saturday 2026-12-05 15:00Z
  const now = d("2026-12-05T15:00:00Z");

  const cases: [RangePresetName, string, string][] = [
    ["today", "2026-12-05T00:00:00.000Z", "2026-12-06T00:00:00.000Z"],
    ["yesterday", "2026-12-04T00:00:00.000Z", "2026-12-05T00:00:00.000Z"],
    ["thisWeek", "2026-11-30T00:00:00.000Z", "2026-12-07T00:00:00.000Z"],
    ["lastWeek", "2026-11-23T00:00:00.000Z", "2026-11-30T00:00:00.000Z"],
    ["thisMonth", "2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"],
    ["lastMonth", "2026-11-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z"],
    ["thisYear", "2026-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"],
    ["last30Days", "2026-11-06T00:00:00.000Z", "2026-12-06T00:00:00.000Z"],
  ];
  it.each(cases)("%s (UTC, Monday start)", (name, start, end) => {
    expect(iso(rangePreset(name, { ...base, now }))).toEqual([start, end]);
  });

  it("covers every preset name", () => {
    expect(RANGE_PRESET_NAMES).toEqual(cases.map(([n]) => n));
  });

  it("thisWeek and lastWeek follow weekStartsOn (Sunday start)", () => {
    const sun = { ...base, weekStartsOn: 0 as WeekStart, now };
    expect(iso(rangePreset("thisWeek", sun))).toEqual(["2026-11-29T00:00:00.000Z", "2026-12-06T00:00:00.000Z"]);
    expect(iso(rangePreset("lastWeek", sun))).toEqual(["2026-11-22T00:00:00.000Z", "2026-11-29T00:00:00.000Z"]);
  });

  it("the preset is chosen by the local date, not the UTC date", () => {
    // 2026-12-06T03:00Z is still Saturday evening in New York.
    const ny = { timeZone: "America/New_York", weekStartsOn: 1 as WeekStart, now: d("2026-12-06T03:00:00Z") };
    expect(iso(rangePreset("today", ny))).toEqual(["2026-12-05T05:00:00.000Z", "2026-12-06T05:00:00.000Z"]);
    expect(iso(rangePreset("thisWeek", ny))).toEqual(["2026-11-30T05:00:00.000Z", "2026-12-07T05:00:00.000Z"]);
  });

  it("today on the spring-forward day is 23h, on the fall-back day 25h", () => {
    const spring = rangePreset("today", { timeZone: "America/New_York", weekStartsOn: 1, now: d("2026-03-08T18:00:00Z") });
    expect(hours(spring)).toBe(23);
    expect(iso(spring)).toEqual(["2026-03-08T05:00:00.000Z", "2026-03-09T04:00:00.000Z"]);
    const fall = rangePreset("today", { timeZone: "America/New_York", weekStartsOn: 1, now: d("2026-11-01T18:00:00Z") });
    expect(hours(fall)).toBe(25);
  });

  it("yesterday of the day after spring forward is the 23h day", () => {
    const r = rangePreset("yesterday", { timeZone: "America/New_York", weekStartsOn: 1, now: d("2026-03-09T15:00:00Z") });
    expect(hours(r)).toBe(23);
  });

  describe("month and year boundaries", () => {
    const at = (s: string, name: RangePresetName, timeZone = "UTC") =>
      iso(rangePreset(name, { timeZone, weekStartsOn: 1, now: d(s) }));

    it("lastMonth in January is December of the previous year", () => {
      expect(at("2027-01-15T12:00:00Z", "lastMonth")).toEqual(["2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"]);
    });
    it("thisMonth in December ends on Jan 1", () => {
      expect(at("2026-12-31T23:59:59Z", "thisMonth")).toEqual(["2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"]);
    });
    it("yesterday on Jan 1 is Dec 31", () => {
      expect(at("2027-01-01T05:00:00Z", "yesterday")).toEqual(["2026-12-31T00:00:00.000Z", "2027-01-01T00:00:00.000Z"]);
    });
    it("thisMonth in a leap year February has 29 days (2028-02-29)", () => {
      const r = rangePreset("thisMonth", { timeZone: "UTC", weekStartsOn: 1, now: d("2028-02-29T12:00:00Z") });
      expect(iso(r)).toEqual(["2028-02-01T00:00:00.000Z", "2028-03-01T00:00:00.000Z"]);
      expect(hours(r) / 24).toBe(29);
    });
    it("thisMonth in a non-leap February has 28 days", () => {
      const r = rangePreset("thisMonth", { timeZone: "UTC", weekStartsOn: 1, now: d("2027-02-15T12:00:00Z") });
      expect(hours(r) / 24).toBe(28);
    });
    it("lastMonth from March in a leap year is 29 days", () => {
      const r = rangePreset("lastMonth", { timeZone: "UTC", weekStartsOn: 1, now: d("2028-03-10T12:00:00Z") });
      expect(hours(r) / 24).toBe(29);
    });
    it("today on the leap day itself, and the day after, in Kolkata", () => {
      expect(at("2028-02-29T10:00:00Z", "today", "Asia/Kolkata")).toEqual(["2028-02-28T18:30:00.000Z", "2028-02-29T18:30:00.000Z"]);
      expect(at("2028-02-29T19:00:00Z", "today", "Asia/Kolkata")).toEqual(["2028-02-29T18:30:00.000Z", "2028-03-01T18:30:00.000Z"]);
    });
    it("thisYear in a leap year is 366 days", () => {
      const r = rangePreset("thisYear", { timeZone: "UTC", weekStartsOn: 1, now: d("2028-06-01T00:00:00Z") });
      expect(hours(r) / 24).toBe(366);
    });
    it("last30Days spans the leap day and is 30 days long", () => {
      const r = rangePreset("last30Days", { timeZone: "UTC", weekStartsOn: 1, now: d("2028-03-10T12:00:00Z") });
      expect(iso(r)).toEqual(["2028-02-10T00:00:00.000Z", "2028-03-11T00:00:00.000Z"]);
    });
    it("last30Days across a DST change keeps 30 local days (not 720h)", () => {
      const r = rangePreset("last30Days", { timeZone: "America/New_York", weekStartsOn: 1, now: d("2026-03-20T12:00:00Z") });
      expect(iso(r)).toEqual(["2026-02-19T05:00:00.000Z", "2026-03-21T04:00:00.000Z"]);
      expect(hours(r)).toBe(30 * 24 - 1);
    });
    it("thisMonth for Chatham starts on the local first of the month", () => {
      const r = rangePreset("thisMonth", { timeZone: "Pacific/Chatham", weekStartsOn: 1, now: d("2026-07-15T00:00:00Z") });
      expect(iso(r)).toEqual(["2026-06-30T11:15:00.000Z", "2026-07-31T11:15:00.000Z"]);
    });
  });

  it("is deterministic: results do not depend on process.env.TZ", () => {
    const before = iso(rangePreset("thisWeek", { ...base, now }));
    const prev = process.env.TZ;
    process.env.TZ = "Pacific/Auckland";
    try {
      expect(iso(rangePreset("thisWeek", { ...base, now }))).toEqual(before);
    } finally {
      if (prev === undefined) delete process.env.TZ;
      else process.env.TZ = prev;
    }
  });
});

describe("dayLabel", () => {
  const now = d("2026-12-05T15:00:00Z"); // Saturday
  const cases: [string, string, string, string][] = [
    ["same local day", "2026-12-05T01:00:00Z", "UTC", "Today"],
    ["previous local day", "2026-12-04T23:59:59Z", "UTC", "Yesterday"],
    ["two days ago", "2026-12-03T12:00:00Z", "UTC", "Thu, Dec 3"],
    ["future day", "2026-12-07T12:00:00Z", "UTC", "Mon, Dec 7"],
    ["last year", "2025-12-05T12:00:00Z", "UTC", "Fri, Dec 5"],
    ["leap day", "2028-02-29T12:00:00Z", "UTC", "Tue, Feb 29"],
    // 2026-12-05T03:00Z is still Dec 4 in New York, and "now" there is Dec 5 10:00
    ["local day differs from UTC day", "2026-12-05T03:00:00Z", "America/New_York", "Yesterday"],
    ["Kolkata: 19:00Z is already tomorrow's date", "2026-12-05T19:00:00Z", "Asia/Kolkata", "Sun, Dec 6"],
  ];
  it.each(cases)("%s", (_l, instant, tz, expected) => {
    expect(dayLabel(d(instant), now, tz)).toBe(expected);
  });

  it("'now' is judged in the given zone as well", () => {
    // 2026-12-05T23:30Z is Saturday in New York but already Sunday in Kolkata.
    const late = d("2026-12-05T23:30:00Z");
    expect(dayLabel(d("2026-12-05T10:00:00Z"), late, "America/New_York")).toBe("Today");
    expect(dayLabel(d("2026-12-05T10:00:00Z"), late, "Asia/Kolkata")).toBe("Yesterday");
  });
});

describe("startOfLocalDay: sweep every day of 2026 and 2028 across zones", () => {
  const zones = [
    "UTC",
    "America/New_York",
    "America/Havana",
    "America/Sao_Paulo",
    "Europe/London",
    "Europe/Berlin",
    "Africa/Cairo",
    "Asia/Kolkata",
    "Asia/Kathmandu",
    "Australia/Lord_Howe",
    "Australia/Sydney",
    "Pacific/Chatham",
    "Pacific/Apia",
    "Pacific/Kiritimati",
    "Pacific/Pago_Pago",
  ];
  it.each(zones)("%s: each day starts at its first instant and days tile the timeline with no gaps", (tz) => {
    for (const year of [2026, 2028]) {
      let date = `${year}-01-01`;
      let prevEnd: number | null = null;
      while (date < `${year + 1}-01-01`) {
        const start = startOfLocalDay(date, tz);
        expect(localDate(start, tz), `${tz} ${date} start is on the date`).toBe(date);
        expect(localDate(new Date(start.getTime() - 1), tz) < date, `${tz} ${date} 1ms earlier is the day before`).toBe(true);
        if (prevEnd !== null) expect(start.getTime(), `${tz} ${date} is contiguous`).toBe(prevEnd);
        const next = addDays(date, 1);
        prevEnd = startOfLocalDay(next, tz).getTime();
        date = next;
      }
    }
  });
});
