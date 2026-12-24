import type { Formatter } from "@/lib/format";
import { PROJECT_COLORS } from "@/lib/project-colors";
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";

export type ChartUnit = "day" | "week" | "month";
/** Inclusive civil dates. A day bucket has `from === to`; a week or month bucket is clipped to the report's range. */
export type ChartBucket = { from: string; to: string };

const MAX_DAILY_BARS = 31;
/** Past half a year, weekly bars are too thin to read: a year is twelve months, not fifty-three slivers. */
const MAX_WEEKLY_DAYS = 182;

const monthAfter = (day: string) => {
  const [year, month] = day.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
};

export function chartBuckets(from: string, to: string, weekStartsOn: WeekStart): { unit: ChartUnit; buckets: ChartBucket[] } {
  const unit: ChartUnit = to < addDays(from, MAX_DAILY_BARS) ? "day" : to < addDays(from, MAX_WEEKLY_DAYS) ? "week" : "month";
  const buckets: ChartBucket[] = [];
  for (let day = from; day <= to; ) {
    const next = unit === "day" ? addDays(day, 1) : unit === "week" ? addDays(startOfWeekDate(day, weekStartsOn), 7) : monthAfter(day);
    const last = addDays(next, -1);
    buckets.push({ from: day, to: last < to ? last : to });
    day = next;
  }
  return { unit, buckets };
}

const civil = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });
const WEEKDAY = civil({ weekday: "short" });
const at = (date: string) => new Date(`${date}T00:00:00Z`);

/** Palette colors far apart from each other, so neighbouring slices differ in hue. */
const SLICE_HUES = [0, 6, 3, 9, 1, 8, 5, 10].map((i) => PROJECT_COLORS[i]!);

export const weekdayName = (date: string) => WEEKDAY.format(at(date));
const MONTH = civil({ month: "short" });
const MONTH_YEAR = civil({ month: "long", year: "numeric" });
export const monthName = (date: string) => MONTH.format(at(date));
export function bucketLabel({ from, to }: ChartBucket, fmt: Pick<Formatter, "date">, unit?: ChartUnit): string {
  if (unit === "month" && from.endsWith("-01") && addDays(to, 1).endsWith("-01")) return MONTH_YEAR.format(at(from));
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

export const MAX_SLICES = 8;

/**
 * The share chart reads up to MAX_SLICES slices. With more groups, the largest stay and the rest become one "Other":
 * the indexes to show, largest first, and the indexes folded away. Up to the limit, the report's own order is kept.
 */
export function foldSlices(seconds: number[]): { shown: number[]; rest: number[] } {
  const all = seconds.map((_, i) => i);
  if (all.length <= MAX_SLICES) return { shown: all, rest: [] };
  const bySize = [...all].sort((a, b) => seconds[b]! - seconds[a]! || a - b);
  return { shown: bySize.slice(0, MAX_SLICES - 1), rest: bySize.slice(MAX_SLICES - 1) };
}

/**
 * A color for each group that has none of its own (clients, people, tags): distinct hues from the project palette, in
 * turn. A missing value ("(No tag)") and "Other" stay muted, so missing data is never the loudest slice. Color is never
 * the only key: the chart numbers its slices and its legend alike.
 */
export function sliceColors(keys: (string | null)[]): string[] {
  let named = 0;
  return keys.map((key) => (key === null ? "var(--muted-foreground)" : SLICE_HUES[named++ % SLICE_HUES.length]!));
}
