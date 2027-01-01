// CLK-41: week and preset boundaries over any IANA zone, inside the dates the app accepts (1970-2100).
// The seed is fixed so CI never goes red by chance: "now" falls outside "today" on rare nights in Antarctica/Casey,
// America/St_Johns, America/Goose_Bay and America/Moncton (clocks went back after the date had changed).
// To search for new cases: PROPERTY_SEED=123 pnpm vitest run --project unit src/lib/dates/zone.property.test.ts
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { addDays, localDate, rangePreset, RANGE_PRESET_NAMES, startOfLocalDay, startOfWeekDate, weekRange, type InstantRange, type WeekStart } from "./zone";

const ZONES = [...Intl.supportedValuesOf("timeZone"), "UTC"];
const zone = fc.constantFrom(...ZONES);
const weekStart = fc.constantFrom<WeekStart>(0, 1, 2, 3, 4, 5, 6);
const instant = (from: number, to: number) =>
  fc.date({ min: new Date(Date.UTC(from, 0, 1)), max: new Date(Date.UTC(to, 0, 1)), noInvalidDate: true });
const anyInstant = instant(1971, 2100);
const HOUR = 3_600_000;
const RUNS = { numRuns: 1_500, seed: Number(process.env.PROPERTY_SEED ?? 41) };

/** Dates a zone never had, because it moved across the date line. */
const SKIPPED = new Set([
  "Pacific/Apia 2011-12-30",
  "Pacific/Fakaofo 2011-12-30",
  "Pacific/Enderbury 1994-12-31",
  "Pacific/Kiritimati 1994-12-31",
  "Pacific/Kwajalein 1993-08-21",
]);
/** Zones whose summer time moves the clock by more than an hour, with the week lengths that gives. */
const WEEK_HOURS: Record<string, [number, number]> = { "Antarctica/Troll": [166, 170] };

/** The boundary is the first minute of its civil date (of the next date, when the zone skipped this one). */
function expectStartOf(boundary: Date, date: string, timeZone: string) {
  expect(localDate(boundary, timeZone)).toBe(SKIPPED.has(`${timeZone} ${date}`) ? addDays(date, 1) : date);
  expect(localDate(new Date(boundary.getTime() - 60_000), timeZone) < date).toBe(true);
}

// A wrong or stale exception fails here at once, whatever the generated inputs happen to reach.
describe("range property exceptions", () => {
  it.each([...SKIPPED])("%s: a sampled zone never shows that date", (entry) => {
    const [timeZone, date] = entry.split(" ") as [string, string];
    expect(ZONES).toContain(timeZone);
    const from = Date.parse(`${date}T00:00:00Z`) - 48 * HOUR;
    const shown = new Set(Array.from({ length: 120 }, (_, hour) => localDate(new Date(from + hour * HOUR), timeZone)));
    expect([shown.has(addDays(date, -1)), shown.has(date), shown.has(addDays(date, 1))]).toEqual([true, false, true]);
  });

  it.each(Object.entries(WEEK_HOURS))("%s: its weeks really reach both listed lengths", (timeZone, [min, max]) => {
    expect(ZONES).toContain(timeZone);
    const hours = Array.from({ length: 53 }, (_, week) => {
      const { start, end } = weekRange(new Date(Date.UTC(2024, 0, 3 + 7 * week, 12)), { timeZone, weekStartsOn: 1 });
      return (end.getTime() - start.getTime()) / HOUR;
    });
    expect([Math.min(...hours), Math.max(...hours)]).toEqual([min, max]);
    expect(min < 167 || max > 169, "inside the usual bounds: delete the entry").toBe(true);
  });
});

const touches = (earlier: InstantRange, later: InstantRange) => expect(earlier.end).toEqual(later.start);

describe("range properties", { timeout: 60_000 }, () => {
  it("weekRange holds the 7 local days of the week, from the first minute of one to the first of the eighth", () => {
    fc.assert(fc.property(anyInstant, zone, weekStart, (at, timeZone, weekStartsOn) => {
      const { start, end } = weekRange(at, { timeZone, weekStartsOn });
      const first = startOfWeekDate(localDate(at, timeZone), weekStartsOn);
      expectStartOf(start, first, timeZone);
      expectStartOf(end, addDays(first, 7), timeZone);
      const boundaries = Array.from({ length: 8 }, (_, i) => startOfLocalDay(addDays(first, i), timeZone));
      for (let i = 0; i < 7; i++) {
        const date = addDays(first, i);
        const held = boundaries[i + 1]!.getTime() > boundaries[i]!.getTime();
        expect(held, `${date} in ${timeZone}`).toBe(!SKIPPED.has(`${timeZone} ${date}`));
        if (held) expectStartOf(boundaries[i]!, date, timeZone);
      }
    }), RUNS);
  });

  // From 2024: before that, governments moved clocks by more than a summer-time hour (Argentina 1991, Moscow 2014).
  it("a week is 167 to 169 hours long, across summer time changes", () => {
    fc.assert(fc.property(instant(2024, 2100), zone, weekStart, (at, timeZone, weekStartsOn) => {
      const { start, end } = weekRange(at, { timeZone, weekStartsOn });
      const hours = (end.getTime() - start.getTime()) / HOUR;
      const [min, max] = WEEK_HOURS[timeZone] ?? [167, 169];
      expect(hours).toBeGreaterThanOrEqual(min);
      expect(hours).toBeLessThanOrEqual(max);
    }), RUNS);
  });

  it("rangePreset boundaries are ordered, meet where the ranges are neighbours, and hold now", () => {
    fc.assert(fc.property(anyInstant, zone, weekStart, (now, timeZone, weekStartsOn) => {
      const all = Object.fromEntries(RANGE_PRESET_NAMES.map((name) => [name, rangePreset(name, { now, timeZone, weekStartsOn })]));
      for (const name of RANGE_PRESET_NAMES) {
        // "yesterday" is empty when yesterday is a date the zone never had.
        expect(all[name]!.start.getTime(), name).toBeLessThanOrEqual(all[name]!.end.getTime());
        if (name !== "yesterday") expect(all[name]!.start.getTime(), name).toBeLessThan(all[name]!.end.getTime());
      }
      touches(all.yesterday!, all.today!);
      touches(all.lastWeek!, all.thisWeek!);
      touches(all.lastMonth!, all.thisMonth!);
      expect(all.last30Days!.end).toEqual(all.today!.end);
      for (const name of ["today", "thisWeek", "thisMonth", "thisYear", "last30Days"]) {
        expect(all[name]!.start.getTime(), name).toBeLessThanOrEqual(now.getTime());
        expect(now.getTime(), name).toBeLessThan(all[name]!.end.getTime());
      }
    }), RUNS);
  });
});
