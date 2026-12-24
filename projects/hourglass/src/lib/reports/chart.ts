import type { Formatter } from "@/lib/format";
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";

export type ChartUnit = "day" | "week" | "month";
/** Inclusive civil dates. A day bucket has `from === to`; a week or month bucket is clipped to the report's range. */
export type ChartBucket = { from: string; to: string };

const MAX_DAILY_BARS = 31;
/** Half a year. Beyond it weekly bars are too many to tell apart, so a bar is a month. */
const MAX_WEEKLY_DAYS = 183;

function unitFor(from: string, to: string): ChartUnit {
  if (to < addDays(from, MAX_DAILY_BARS)) return "day";
  return to < addDays(from, MAX_WEEKLY_DAYS) ? "week" : "month";
}

/** The first day of the bucket after the one holding `day`. */
const NEXT: Record<ChartUnit, (day: string, weekStartsOn: WeekStart) => string> = {
  day: (day) => addDays(day, 1),
  week: (day, weekStartsOn) => addDays(startOfWeekDate(day, weekStartsOn), 7),
  // 32 days past the 1st is always inside the following month.
  month: (day) => `${addDays(`${day.slice(0, 7)}-01`, 32).slice(0, 7)}-01`,
};

export function chartBuckets(from: string, to: string, weekStartsOn: WeekStart): { unit: ChartUnit; buckets: ChartBucket[] } {
  const unit = unitFor(from, to);
  const buckets: ChartBucket[] = [];
  for (let day = from; day <= to; ) {
    const next = NEXT[unit](day, weekStartsOn);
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
const MONTH_YEAR = civil({ month: "short", year: "numeric" });
export const monthName = (date: string) => MONTH.format(at(date));

export function bucketLabel({ from, to }: ChartBucket, fmt: Pick<Formatter, "date">, unit?: ChartUnit): string {
  if (unit === "month") return MONTH_YEAR.format(at(from));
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

/** The theme's chart colours, then a softer pass of the same five for a ring with more groups. */
const HUES = [1, 3, 2, 4, 5].map((n) => `var(--chart-${n})`);
const COLORS = [...HUES, ...HUES.map((hue) => `color-mix(in oklab, ${hue} 55%, var(--foreground))`)];
/** For "(No tag)", "(No client)" and "Other", so what has no name is never the loudest slice. */
const QUIET = "var(--muted-foreground)";

/** One colour per slice, in order; a `null` key is a slice without a name of its own. */
export function sliceColors(keys: (string | null)[]): string[] {
  let named = 0;
  return keys.map((key) => (key === null ? QUIET : COLORS[named++ % COLORS.length]!));
}

export const MAX_SLICES = 8;

/** The largest eight groups keep their slice; the rest are folded into one "Other". */
export function foldOther<T extends { seconds: number }>(groups: T[]): { shown: T[]; rest: T[] } {
  if (groups.length <= MAX_SLICES) return { shown: groups, rest: [] };
  const largest = [...groups].sort((a, b) => b.seconds - a.seconds).slice(0, MAX_SLICES);
  return { shown: groups.filter((g) => largest.includes(g)), rest: groups.filter((g) => !largest.includes(g)) };
}
