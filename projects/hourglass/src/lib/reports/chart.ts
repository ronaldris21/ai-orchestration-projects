import type { Formatter } from "@/lib/format";
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";

export type ChartUnit = "day" | "week" | "month";
/** Inclusive civil dates. A day bucket has `from === to`; a week bucket is clipped to the report's range. */
export type ChartBucket = { from: string; to: string };

const MAX_DAILY_BARS = 31;
/** Past this a week per bar is too thin to read: the bars become months. */
const MAX_WEEKLY_BARS_DAYS = 182;

function chartUnit(from: string, to: string): ChartUnit {
  if (to < addDays(from, MAX_DAILY_BARS)) return "day";
  return to < addDays(from, MAX_WEEKLY_BARS_DAYS) ? "week" : "month";
}

/** The first day of the bucket after the one that holds `day`. */
function nextBucket(unit: ChartUnit, day: string, weekStartsOn: WeekStart): string {
  if (unit === "day") return addDays(day, 1);
  if (unit === "week") return addDays(startOfWeekDate(day, weekStartsOn), 7);
  const [y, m] = day.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
}

export function chartBuckets(from: string, to: string, weekStartsOn: WeekStart): { unit: ChartUnit; buckets: ChartBucket[] } {
  const unit = chartUnit(from, to);
  const buckets: ChartBucket[] = [];
  for (let day = from; day <= to; ) {
    const next = nextBucket(unit, day, weekStartsOn);
    const last = addDays(next, -1);
    buckets.push({ from: day, to: last < to ? last : to });
    day = next;
  }
  return { unit, buckets };
}

const civil = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });
const WEEKDAY = civil({ weekday: "short" });
const at = (date: string) => new Date(`${date}T00:00:00Z`);

export const weekdayName = (date: string) => WEEKDAY.format(at(date));
const MONTH = civil({ month: "short" });
export const monthName = (date: string) => MONTH.format(at(date));
export function bucketLabel({ from, to }: ChartBucket, fmt: Pick<Formatter, "date">): string {
  return from === to ? fmt.date(from, { weekday: true }) : `${fmt.date(from)} – ${fmt.date(to)}`;
}

const HOUR = 3600;
const STEPS = [
  HOUR / 4,
  HOUR / 2,
  ...[1, 10, 100, 1000, 10_000].flatMap((magnitude) => (magnitude === 1 ? [1, 2, 4, 5] : [1, 2, 5]).map((n) => n * magnitude * HOUR)),
];
const MAX_STEPS = 3;

/** Gridline values in seconds, from 0 up to the first round number at or above the tallest bar. */
export function axisTicks(maxSeconds: number): number[] {
  if (maxSeconds <= 0) return [0, HOUR];
  const step = STEPS.find((s) => maxSeconds <= s * MAX_STEPS) ?? Math.ceil(maxSeconds / MAX_STEPS / HOUR) * HOUR;
  return Array.from({ length: Math.ceil(maxSeconds / step) + 1 }, (_, i) => i * step);
}

export const tickLabel = (seconds: number) => (seconds > 0 && seconds < HOUR ? `${seconds / 60}m` : `${seconds / HOUR}h`);

/** Each slice's start and length as percentages of the ring. The ring is the sum of the slices, so it always closes. */
export function donutSlices(seconds: number[]): { offset: number; share: number }[] {
  const sum = seconds.reduce((n, s) => n + s, 0);
  let offset = 0;
  return seconds.map((value) => {
    const share = sum > 0 ? (value / sum) * 100 : 0;
    const slice = { offset, share };
    offset += share;
    return slice;
  });
}

/** How many named slices the share chart draws before it folds the rest into one. */
export const MAX_SLICES = 8;

export type Share = { key: string | null; label: string; seconds: number; color?: string | null; secondary: string | null };

/** The groups the share chart draws: past MAX_SLICES, the rest are one "Other" slice. */
export function foldShares<T extends Share>(groups: T[]): (T | Share)[] {
  if (groups.length <= MAX_SLICES) return groups;
  const rest = groups.slice(MAX_SLICES);
  return [...groups.slice(0, MAX_SLICES), { key: "other", label: `Other (${rest.length})`, seconds: rest.reduce((n, g) => n + g.seconds, 0), color: null, secondary: null }];
}
