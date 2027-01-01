// CLK-41: grouping entries into days and weeks, over generated entries in any IANA zone.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { entryDurationSeconds, groupEntriesByWeekAndDay } from "./group";
import { localDate, startOfWeekDate, type WeekStart } from "../dates/zone";

const ZONES = [...Intl.supportedValuesOf("timeZone"), "UTC"];
const DAY_S = 86_400;

const entry = fc.record({
  // Seconds from the batch's anchor: a few weeks, so that entries share days and weeks.
  after: fc.integer({ min: -20 * DAY_S, max: 20 * DAY_S }),
  length: fc.integer({ min: 0, max: 100 * 3600 }),
  running: fc.boolean(),
  stored: fc.boolean(),
});

const batch = fc.record({
  anchor: fc.date({ min: new Date("1971-01-01T00:00:00Z"), max: new Date("2100-01-01T00:00:00Z"), noInvalidDate: true }),
  timeZone: fc.constantFrom(...ZONES),
  weekStartsOn: fc.constantFrom<WeekStart>(0, 1, 2, 3, 4, 5, 6),
  entries: fc.array(entry, { maxLength: 25 }),
});

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

describe("grouping properties", { timeout: 60_000 }, () => {
  it("puts every entry in exactly one day of one week, and the totals add up", () => {
    fc.assert(fc.property(batch, ({ anchor, timeZone, weekStartsOn, entries }) => {
      const rows = entries.map((e, id) => {
        const startedAt = new Date(anchor.getTime() + e.after * 1000);
        const endedAt = e.running ? null : new Date(startedAt.getTime() + e.length * 1000);
        return { id, startedAt, endedAt, durationSeconds: e.stored && !e.running ? e.length : null };
      });
      const now = new Date(anchor.getTime() + 25 * DAY_S * 1000);
      const weeks = groupEntriesByWeekAndDay(rows, { timeZone, weekStartsOn, now });
      const days = weeks.flatMap((week) => week.days.map((day) => ({ week, day })));

      expect(days.flatMap(({ day }) => day.entries.map((e) => e.id)).sort((a, b) => a - b)).toEqual(rows.map((r) => r.id));
      expect(new Set(days.map(({ day }) => day.date)).size).toBe(days.length);
      for (const { week, day } of days) {
        expect(day.entries.map((e) => localDate(e.startedAt, timeZone))).toEqual(day.entries.map(() => day.date));
        expect(startOfWeekDate(day.date, weekStartsOn)).toBe(week.weekStartDate);
        expect(day.totalSeconds).toBe(sum(day.entries.map((e) => entryDurationSeconds(e, now))));
      }
      for (const week of weeks) expect(week.totalSeconds).toBe(sum(week.days.map((day) => day.totalSeconds)));
    }), { numRuns: 1_000 });
  });
});
