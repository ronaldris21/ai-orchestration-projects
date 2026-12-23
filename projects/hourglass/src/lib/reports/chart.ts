import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";

export type ChartUnit = "day" | "week";
/** Inclusive civil dates. A day bucket has `from === to`; a week bucket is clipped to the report's range. */
export type ChartBucket = { from: string; to: string };

const MAX_DAILY_BARS = 31;

export function chartBuckets(from: string, to: string, weekStartsOn: WeekStart): { unit: ChartUnit; buckets: ChartBucket[] } {
  const unit: ChartUnit = to < addDays(from, MAX_DAILY_BARS) ? "day" : "week";
  const buckets: ChartBucket[] = [];
  for (let day = from; day <= to; ) {
    const next = unit === "day" ? addDays(day, 1) : addDays(startOfWeekDate(day, weekStartsOn), 7);
    const last = addDays(next, -1);
    buckets.push({ from: day, to: last < to ? last : to });
    day = next;
  }
  return { unit, buckets };
}

const civil = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });
const WEEKDAY = civil({ weekday: "short" });
const MONTH_DAY = civil({ month: "short", day: "numeric" });
const WEEKDAY_MONTH_DAY = civil({ weekday: "short", month: "short", day: "numeric" });
const at = (date: string) => new Date(`${date}T00:00:00Z`);

export const weekdayName = (date: string) => WEEKDAY.format(at(date));
export const monthDay = (date: string) => MONTH_DAY.format(at(date));

export function bucketLabel({ from, to }: ChartBucket): string {
  return from === to ? WEEKDAY_MONTH_DAY.format(at(from)) : `${monthDay(from)} – ${monthDay(to)}`;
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

/** Shades of the text colour, each at 3:1 or better on a card in both themes. */
const shade = (share: number) => `color-mix(in oklab, var(--foreground) ${share}%, var(--card))`;
/** For "(No tag)", "(No client)" and the like, so missing data is never the loudest slice. */
const QUIET = shade(48);
const SHADES = [75, 95, 60, 85].map(shade);

export function neutralSliceColors(keys: (string | null)[]): string[] {
  let named = 0;
  const colors = keys.map((key) => (key === null ? QUIET : SHADES[named++ % SHADES.length]!));
  // The ring closes: a last slice that would touch a first slice of the same shade takes the next one.
  if (colors.length > 1 && colors.at(-1) === colors[0]) colors[colors.length - 1] = SHADES[1]!;
  return colors;
}
