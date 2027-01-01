/**
 * Group time entries into weeks and days in the user's time zone. Pure.
 */
import { sumDurations } from "./duration";
import { addDays, localDate, startOfLocalDay, startOfWeekDate, type WeekStart } from "../dates/zone";

/** The fields grouping needs. `T` can carry any extra fields (id, description, …). */
export type GroupableEntry = {
  startedAt: Date;
  /** null = timer still running. */
  endedAt: Date | null;
  /** Stored seconds. When absent, derived from the timestamps. */
  durationSeconds?: number | null;
};

export type DayGroup<T> = {
  /** Local civil date, "YYYY-MM-DD". */
  date: string;
  /** First instant of that local day. */
  start: Date;
  totalSeconds: number;
  /** Newest first. */
  entries: T[];
};

export type WeekGroup<T> = {
  /** Local civil date of the first day of the week. */
  weekStartDate: string;
  /** First instant of the week (UTC). */
  start: Date;
  /** First instant of the next week (UTC, exclusive). */
  end: Date;
  totalSeconds: number;
  /** Newest first. */
  days: DayGroup<T>[];
};

/**
 * Seconds an entry counts for: stored `durationSeconds`, else `endedAt - startedAt`, else
 * (running) `now - startedAt`. Whole seconds, never negative.
 */
export function entryDurationSeconds(entry: GroupableEntry, now: Date): number {
  if (entry.endedAt === null) {
    return Math.max(0, Math.floor((now.getTime() - entry.startedAt.getTime()) / 1000));
  }
  if (entry.durationSeconds != null) return entry.durationSeconds;
  return Math.max(0, Math.floor((entry.endedAt.getTime() - entry.startedAt.getTime()) / 1000));
}

/**
 * Weeks (newest first) → days (newest first) → entries (newest first). An entry belongs to
 * the local day of its `startedAt`, even if it runs past midnight. Totals are exact integer
 * sums of the rows, so a day total equals the sum of its entries and a week total equals the
 * sum of its days. A running entry counts up to `now`.
 */
export function groupEntriesByWeekAndDay<T extends GroupableEntry>(
  entries: readonly T[],
  { timeZone, weekStartsOn, now }: { timeZone: string; weekStartsOn: WeekStart; now: Date },
): WeekGroup<T>[] {
  const byDay = new Map<string, { entry: T; seconds: number }[]>();
  for (const entry of entries) {
    const key = localDate(entry.startedAt, timeZone);
    const rows = byDay.get(key) ?? [];
    rows.push({ entry, seconds: entryDurationSeconds(entry, now) });
    byDay.set(key, rows);
  }

  const byWeek = new Map<string, DayGroup<T>[]>();
  for (const [date, rows] of byDay) {
    rows.sort((a, b) => b.entry.startedAt.getTime() - a.entry.startedAt.getTime());
    const day: DayGroup<T> = {
      date,
      start: startOfLocalDay(date, timeZone),
      totalSeconds: sumDurations(rows.map((r) => r.seconds)),
      entries: rows.map((r) => r.entry),
    };
    const weekKey = startOfWeekDate(date, weekStartsOn);
    const days = byWeek.get(weekKey) ?? [];
    days.push(day);
    byWeek.set(weekKey, days);
  }

  return [...byWeek.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([weekStartDate, days]) => {
      days.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
      return {
        weekStartDate,
        start: startOfLocalDay(weekStartDate, timeZone),
        end: startOfLocalDay(addDays(weekStartDate, 7), timeZone),
        totalSeconds: sumDurations(days.map((d) => d.totalSeconds)),
        days,
      };
    });
}
