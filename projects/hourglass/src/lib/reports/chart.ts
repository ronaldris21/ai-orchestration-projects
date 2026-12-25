import type { Formatter } from "@/lib/format";
import type { Group } from "@/lib/reports/summary-url";
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";

export type ChartUnit = "day" | "week" | "month";
/** Inclusive civil dates. A day bucket has `from === to`; a week or month bucket is clipped to the report's range. */
export type ChartBucket = { from: string; to: string };

const MAX_DAILY_BARS = 31;
/** About a quarter: past it there are more weeks than read as bars, so the bars are months. */
const MAX_WEEKLY_DAYS = 92;

const firstOfNextMonth = (day: string) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 1)).toISOString().slice(0, 10);

function unitFor(from: string, to: string): ChartUnit {
  if (to < addDays(from, MAX_DAILY_BARS)) return "day";
  return to < addDays(from, MAX_WEEKLY_DAYS) ? "week" : "month";
}

export function chartBuckets(from: string, to: string, weekStartsOn: WeekStart): { unit: ChartUnit; buckets: ChartBucket[] } {
  const unit = unitFor(from, to);
  const after: Record<ChartUnit, (day: string) => string> = {
    day: (day) => addDays(day, 1),
    week: (day) => addDays(startOfWeekDate(day, weekStartsOn), 7),
    month: firstOfNextMonth,
  };
  const buckets: ChartBucket[] = [];
  for (let day = from; day <= to; ) {
    const next = after[unit](day);
    const last = addDays(next, -1);
    buckets.push({ from: day, to: last < to ? last : to });
    day = next;
  }
  return { unit, buckets };
}

const civil = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });
const WEEKDAY = civil({ weekday: "short" });
const at = (date: string) => new Date(`${date}T00:00:00Z`);

const MONTH = civil({ month: "short" });
const MONTH_YEAR = civil({ month: "long", year: "numeric" });

export const weekdayName = (date: string) => WEEKDAY.format(at(date));
export const monthName = (date: string) => MONTH.format(at(date));

const wholeMonth = ({ from, to }: ChartBucket) => from.endsWith("-01") && addDays(to, 1) === firstOfNextMonth(from);

/** `withYear` for a range over two years (`spansYears`), where a day alone doesn't say which one it is. */
export function bucketLabel(bucket: ChartBucket, fmt: Pick<Formatter, "date">, withYear: boolean): string {
  const { from, to } = bucket;
  if (wholeMonth(bucket)) return MONTH_YEAR.format(at(from));
  const year = { year: withYear };
  return from === to ? fmt.date(from, { weekday: true, ...year }) : `${fmt.date(from, year)} – ${fmt.date(to, year)}`;
}

const yearOf = (bucket: ChartBucket) => bucket.from.slice(0, 4);

export const spansYears = (buckets: readonly ChartBucket[]) => buckets.length > 0 && yearOf(buckets[0]!) !== buckets.at(-1)!.to.slice(0, 4);

/** The years an axis writes under the labels it shows (`shown`, in order): under the first and where the year changes. */
export function axisYears(buckets: readonly ChartBucket[], shown: readonly number[]): Map<number, string> {
  const changes = shown.filter((i, k) => k === 0 || yearOf(buckets[i]!) !== yearOf(buckets[shown[k - 1]!]!));
  return new Map(changes.map((i) => [i, yearOf(buckets[i]!)]));
}

/** The bar whose column holds the point `x` of a plot `width` wide that `count` bars share equally. */
export const barAt = (x: number, width: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor((x / width) * count)));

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

/** The ring draws this many groups; the rest are folded into one "Other" slice. */
export const MAX_SLICES = 8;

/** The groups the ring names, biggest first once there are more than it draws, and those it folds together. */
export function foldGroups<T extends { seconds: number }>(groups: readonly T[]): { shown: readonly T[]; rest: readonly T[] } {
  if (groups.length <= MAX_SLICES) return { shown: groups, rest: [] };
  const bySize = [...groups].sort((a, b) => b.seconds - a.seconds);
  return { shown: bySize.slice(0, MAX_SLICES), rest: bySize.slice(MAX_SLICES) };
}

/**
 * The folded groups as one slice. Its `seconds` size the arc. It is not `labeled` for tags: one entry counts in each
 * of its tags, so their sum can pass the report's total and is no time to write down.
 */
export function otherRow(rest: readonly { seconds: number }[], grouping: Group): { name: string; seconds: number; labeled: boolean } {
  return {
    name: `Other (${rest.length} ${grouping}${rest.length === 1 ? "" : "s"})`,
    seconds: rest.reduce((n, group) => n + group.seconds, 0),
    labeled: grouping !== "tag",
  };
}

/** A slice thinner than this (in percent) is numbered outside the ring and always drawn solid: hatching would not read. */
export const THIN_UNDER = 6;
/** Degrees between two numbers outside the ring, so that they don't touch. */
export const OUTSIDE_GAP = 12;
/** The folded slice: fainter than the quiet one of "(No project)", so the two are told apart, and still 3:1 on the card. */
export const OTHER_SLICE = "color-mix(in oklab, var(--muted-foreground) 70%, var(--card))";

/** The angles, in ring order, moved until neighbours are `gap` degrees apart, each bunch centred on where it was. */
function spread(wanted: number[], gap: number): number[] {
  const count = wanted.length;
  if (count < 2) return wanted;
  const freeBefore = (i: number) => (wanted[i]! - wanted[(i + count - 1) % count]! + 360) % 360;
  // Cut the ring in its widest free stretch, so that no bunch straddles the cut.
  const start = wanted.reduce((widest, _, i) => (freeBefore(i) > freeBefore(widest) ? i : widest), 0);
  // Each bunch holds where its first number goes, less the gaps before it; bunches that would cross become one.
  const bunches: { sum: number; size: number }[] = [];
  for (let k = 0; k < count; k++) {
    const i = (start + k) % count;
    let bunch = { sum: wanted[i]! + (i < start ? 360 : 0) - k * gap, size: 1 };
    for (let last = bunches.at(-1); last && last.sum / last.size >= bunch.sum / bunch.size; last = bunches.at(-1)) {
      bunches.pop();
      bunch = { sum: last.sum + bunch.sum, size: last.size + bunch.size };
    }
    bunches.push(bunch);
  }
  const placed = bunches.flatMap(({ sum, size }) => Array<number>(size).fill(sum / size)).map((first, k) => (first + k * gap + 360) % 360);
  return wanted.map((_, i) => placed[(i - start + count) % count]!);
}

/**
 * Which slices are hatched, by trying every pattern that leaves the thin ones solid (a ring has at most `MAX_SLICES`
 * and "Other"). The best has the fewest touching slices of one colour and fill, then the fewest such pairs anywhere,
 * then the most solid slices at the front.
 */
function hatching(items: readonly { color: string; share: number }[]): boolean[] {
  const count = items.length;
  const twins = items.flatMap((a, i) =>
    items.flatMap((b, j) => (j > i && a.color === b.color ? [{ i, j, weight: j - i === 1 || j - i === count - 1 ? count * count : 1 }] : [])),
  );
  const alike = (hatched: boolean[]) => twins.reduce((sum, { i, j, weight }) => sum + (hatched[i] === hatched[j] ? weight : 0), 0);
  let best = items.map(() => false);
  let fewest = alike(best);
  // The first slice is the highest bit, so that counting up tries it solid first.
  for (let bits = 1; bits < 2 ** count; bits++) {
    const hatched = items.map((_, i) => Boolean(bits & (1 << (count - 1 - i))));
    if (hatched.some((is, i) => is && items[i]!.share < THIN_UNDER)) continue;
    const score = alike(hatched);
    if (score < fewest) [best, fewest] = [hatched, score];
  }
  return best;
}

export type SliceMark = { hatched: boolean; label: "inside" | "outside"; angle: number };

/**
 * How each slice of the ring is told apart without its colour. `angle` is where its number goes, in degrees clockwise
 * from twelve o'clock: the middle of the slice, or for a thin one near its middle and clear of the other numbers.
 * Projects can share a colour, so some of its slices are hatched (see `hatching`); a thin slice never is.
 */
export function sliceMarks(items: readonly { color: string; share: number }[]): SliceMark[] {
  const thin = (i: number) => items[i]!.share < THIN_UNDER;
  const hatched = hatching(items);
  const slices = donutSlices(items.map((item) => item.share));
  const middles = slices.map(({ offset, share }) => (offset + share / 2) * 3.6);
  const outside = spread(middles.filter((_, i) => thin(i)), OUTSIDE_GAP);
  let next = 0;
  return items.map((_, i) => ({ hatched: hatched[i]!, label: thin(i) ? "outside" : "inside", angle: thin(i) ? outside[next++]! : middles[i]! }));
}

const mix = (color: string, share: number) => `color-mix(in oklab, ${color} ${share}%, var(--foreground))`;
/** For "(No tag)", "Other" and the like, so what is not one group is never the loudest slice. */
export const QUIET_SLICE = "var(--muted-foreground)";
const SERIES = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", mix("var(--chart-1)", 55), mix("var(--chart-2)", 55), mix("var(--chart-3)", 55)];

/** A colour per slice, in order; a slice without a key stays quiet. Each slice also carries a number. */
export function sliceColors(keys: (string | null)[]): string[] {
  let named = 0;
  return keys.map((key) => (key === null ? QUIET_SLICE : SERIES[named++ % SERIES.length]!));
}
