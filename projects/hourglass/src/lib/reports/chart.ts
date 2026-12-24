import type { Formatter } from "@/lib/format";
import { PROJECT_COLORS } from "@/lib/project-colors";
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";

export type ChartUnit = "day" | "week" | "month";
/** Inclusive civil dates. A day bucket has `from === to`; a week or month bucket is clipped to the report's range. */
export type ChartBucket = { from: string; to: string };

const MAX_DAILY_BARS = 31;
/** Past half a year, weeks are too thin to read: the bars are months. */
const MAX_WEEKLY_DAYS = 182;

function unitFor(from: string, to: string): ChartUnit {
  if (to < addDays(from, MAX_DAILY_BARS)) return "day";
  return to < addDays(from, MAX_WEEKLY_DAYS) ? "week" : "month";
}

const firstOfNextMonth = (day: string) => `${addDays(`${day.slice(0, 7)}-01`, 31).slice(0, 7)}-01`;

const NEXT_BUCKET: Record<ChartUnit, (day: string, weekStartsOn: WeekStart) => string> = {
  day: (day) => addDays(day, 1),
  week: (day, weekStartsOn) => addDays(startOfWeekDate(day, weekStartsOn), 7),
  month: firstOfNextMonth,
};

export function chartBuckets(from: string, to: string, weekStartsOn: WeekStart): { unit: ChartUnit; buckets: ChartBucket[] } {
  const unit = unitFor(from, to);
  const buckets: ChartBucket[] = [];
  for (let day = from; day <= to; ) {
    const next = NEXT_BUCKET[unit](day, weekStartsOn);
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

/** More groups than this and the smallest are drawn as one "Other" slice. */
export const MAX_SLICES = 8;

/** Keeps the first MAX_SLICES groups (a report lists them largest first) and folds the rest into one made by `other`. */
export function foldGroups<T extends { seconds: number }>(groups: readonly T[], other: (count: number, seconds: number) => T): T[] {
  if (groups.length <= MAX_SLICES) return [...groups];
  const rest = groups.slice(MAX_SLICES);
  return [...groups.slice(0, MAX_SLICES), other(rest.length, rest.reduce((n, g) => n + g.seconds, 0))];
}

/** Hues far apart from their neighbours, from the palette the app already uses for projects. */
const HUES = [0, 6, 2, 8, 4, 9, 7, 11].map((i) => PROJECT_COLORS[i]!);
/** For "(No tag)", "(No client)", "Other" and the like, so missing data is never the loudest slice. */
export const QUIET_SLICE = "var(--muted-foreground)";
/** "Other" differs from the missing-value slice, which can sit right beside it. */
export const OTHER_SLICE = "color-mix(in oklab, var(--foreground) 80%, var(--card))";

export function categoricalSliceColors(keys: (string | null)[]): string[] {
  let named = 0;
  return keys.map((key) => (key === null ? QUIET_SLICE : HUES[named++ % HUES.length]!));
}
