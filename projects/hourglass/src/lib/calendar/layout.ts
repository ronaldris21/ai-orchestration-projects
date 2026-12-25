/**
 * Where an entry is drawn in a day column, and how overlapping entries share the column. Pure: no DB, no React.
 *
 * Positions are wall-clock minutes since local midnight (0 to 1440), because the grid's hour rows are wall-clock hours. On
 * a daylight saving day an entry's drawn height can differ from its real length by an hour; its duration label never does,
 * because it comes from the stored seconds.
 */
import { formatInTimeZone } from "date-fns-tz";
import { addDays, groupEntriesByWeekAndDay, startOfLocalDay } from "@/lib/time";

/** The fields layout needs. `T` can carry anything else (description, project, …). */
export type BlockEntry = {
  id: string;
  startedAt: Date;
  /** null = the timer is still running. */
  endedAt: Date | null;
  durationSeconds: number | null;
};

/** One entry's part in one day column. */
export type DayBlock<T extends BlockEntry> = {
  entry: T;
  date: string;
  /** Wall-clock minutes since local midnight. */
  startMinute: number;
  endMinute: number;
  running: boolean;
  continuesFromPrevious: boolean;
  continuesToNext: boolean;
  /** True on the first part of an entry only, so an entry across midnight has its duration written once. */
  showsDuration: boolean;
};

/** The shortest a block is drawn, in pixels: room for one line of text, and the smallest target WCAG 2.5.8 allows. */
export const MIN_BLOCK_PX = 24;
/** The narrowest a lane beside another entry may get, in pixels: a phone's column of 95 px holds three. */
export const MIN_LANE_PX = 28;
/** The room kept for the "+N" chip beside the lanes of a column that cannot hold them all. It is drawn 2 px narrower. */
export const CHIP_PX = 26;
/** Only entries shorter than this may be gathered because they are too low to draw apart. */
export const GROUP_UNDER_MINUTES = 15;

const DAY_MINUTES = 1440;

type Options = { timeZone: string; now: Date };

/** Minutes since local midnight on the wall clock: 0 to 1440, fractions for seconds. */
export function minuteOfDay(instant: Date, timeZone: string): number {
  const [h, m, s] = formatInTimeZone(instant, timeZone, "HH:mm:ss").split(":").map(Number) as [number, number, number];
  return h * 60 + m + s / 60;
}

function wallMinute(instant: Date, dayEnd: Date, timeZone: string): number {
  return instant.getTime() >= dayEnd.getTime() ? DAY_MINUTES : minuteOfDay(instant, timeZone);
}

function partOnDay<T extends BlockEntry>(entry: T, date: string, { timeZone, now }: Options): DayBlock<T> | null {
  const start = entry.startedAt;
  const end = entry.endedAt ?? new Date(Math.max(now.getTime(), start.getTime()));
  const dayStart = startOfLocalDay(date, timeZone);
  const dayEnd = startOfLocalDay(addDays(date, 1), timeZone);
  const empty = end.getTime() === start.getTime();
  if (start.getTime() >= dayEnd.getTime() || end.getTime() < dayStart.getTime() || (end.getTime() === dayStart.getTime() && !empty)) return null;
  const from = start.getTime() < dayStart.getTime() ? dayStart : start;
  const startMinute = wallMinute(from, dayEnd, timeZone);
  return {
    entry,
    date,
    startMinute,
    endMinute: Math.max(startMinute, wallMinute(end, dayEnd, timeZone)),
    running: entry.endedAt === null,
    continuesFromPrevious: start.getTime() < dayStart.getTime(),
    continuesToNext: end.getTime() > dayEnd.getTime(),
    showsDuration: start.getTime() >= dayStart.getTime(),
  };
}

type Timed = { startMinute: number; endMinute: number };

/** The blocks of the local day `date` ("YYYY-MM-DD"): every entry that has time on it, clipped to the day, by start and the longer first. */
export function layoutDay<T extends BlockEntry>(entries: readonly T[], date: string, options: Options): DayBlock<T>[] {
  const blocks = entries.flatMap((e) => partOnDay(e, date, options) ?? []);
  return blocks.sort((a, b) => byStart(a, b) || a.entry.id.localeCompare(b.entry.id));
}

const byStart = (a: Timed, b: Timed) => a.startMinute - b.startMinute || b.endMinute - a.endMinute;

/** One thing to draw: an entry's block, or a stack standing for entries there is no room to draw one by one. */
type Item<T extends BlockEntry> = Timed & ({ kind: "entry"; block: DayBlock<T> } | { kind: "stack"; reason: "short" | "lanes"; blocks: DayBlock<T>[] });

/** An item and where it goes in the day's column. */
export type Placed<T extends BlockEntry> = Item<T> & {
  column: number;
  columns: number;
  /** Pixels kept free of lanes at the right of the column, for the "+N" chip. The chip is the box at `column === columns`. */
  reservedPx: number;
  /** Minutes at the top of the box that a short neighbour above covers: the text starts below them. */
  insetMinutes: number;
};

type ArrangeOptions = {
  /** How many minutes MIN_BLOCK_PX is at the current zoom: a shorter entry is drawn this tall. */
  minMinutes: number;
  /** The column's width in pixels. */
  width: number;
};

/** Boxes closer than this, in minutes, only touch: sums of fractions of a minute are off by a hair. */
const HAIR = 0.01;

/** Where a box ends on screen: a short one is drawn down to the minimum height. */
const drawnEnd = (p: Timed, minMinutes: number) => Math.max(p.endMinute, p.startMinute + minMinutes);

/** Whether the drawn box of `above` comes down over the top of `below`, which starts later. */
const reaches = (above: Timed, below: Timed, minMinutes: number) => drawnEnd(above, minMinutes) - below.startMinute > HAIR;

const span = (blocks: readonly Timed[]): Timed => ({
  startMinute: Math.min(...blocks.map((b) => b.startMinute)),
  endMinute: Math.max(...blocks.map((b) => b.endMinute)),
});

const stackOf = <T extends BlockEntry>(reason: "short" | "lanes", blocks: DayBlock<T>[]): Item<T> => ({ kind: "stack", reason, blocks, ...span(blocks) });
const itemOf = <T extends BlockEntry>(block: DayBlock<T>): Item<T> => ({ kind: "entry", block, startMinute: block.startMinute, endMinute: block.endMinute });
const blocksOf = <T extends BlockEntry>(item: Item<T>): DayBlock<T>[] => (item.kind === "entry" ? [item.block] : item.blocks);

/** Whether the whole finished entry is under `minutes`: not only its part on this day, nor its wall-clock length on a daylight saving day. */
function isUnder({ entry: { startedAt, endedAt }, startMinute, endMinute }: DayBlock<BlockEntry>, minutes: number): boolean {
  return endedAt !== null && endMinute - startMinute < minutes && endedAt.getTime() - startedAt.getTime() < minutes * 60_000;
}

/**
 * Step 1. Short entries whose drawn boxes meet become one stack; every other entry is an item of its own. So is a running
 * timer, however short: the now line would run through a stack's text.
 */
function gatherShorts<T extends BlockEntry>(blocks: readonly DayBlock<T>[], minMinutes: number): Item<T>[] {
  const isShort = (b: DayBlock<T>) => isUnder(b, Math.min(GROUP_UNDER_MINUTES, minMinutes));
  const runs: DayBlock<T>[][] = [];
  for (const block of blocks.filter(isShort)) {
    const run = runs.at(-1);
    if (run && reaches(span(run), block, minMinutes)) run.push(block);
    else runs.push([block]);
  }
  const shorts = runs.map((run) => (run.length > 1 ? stackOf("short", run) : itemOf(run[0]!)));
  return [...blocks.filter((b) => !isShort(b)).map(itemOf), ...shorts].sort(byStart);
}

/**
 * Step 2. Until when an item keeps its lane to itself: its own end. A box drawn taller than its time keeps it to the
 * drawn end when it comes down over a later item with less than a line of room under it, so the two sit side by side.
 */
function laneEnd(item: Timed, items: readonly Timed[], minMinutes: number): number {
  const end = drawnEnd(item, minMinutes);
  const tight = (later: Timed) => later !== item && later.startMinute >= item.endMinute && reaches(item, later, minMinutes) && drawnEnd(later, minMinutes) - end < minMinutes - HAIR;
  // A hair short, so that an item starting right at the drawn end finds the lane free.
  return items.some(tight) ? end - HAIR : item.endMinute;
}

/** An item with the time it needs its lane for. */
type Laned<T extends BlockEntry> = Timed & { item: Item<T>; column: number };

/** Runs of items whose times intersect, directly or through a chain. Items that only touch are in different runs. */
function clusters<P extends Timed>(sorted: readonly P[]): P[][] {
  const out: P[][] = [];
  let end = -Infinity;
  for (const part of sorted) {
    if (part.startMinute >= end) out.push([]);
    out[out.length - 1]!.push(part);
    end = Math.max(end, part.endMinute);
  }
  return out;
}

/** Step 3. Gives each item of a cluster the first lane that is free at its start, then moves the longest entry's lane to the front. */
function assignLanes<T extends BlockEntry>(cluster: readonly Laned<T>[]): { laned: Laned<T>[]; lanes: number } {
  const ends: number[] = [];
  const laned = cluster.map((part) => {
    const free = ends.findIndex((end) => end <= part.startMinute);
    const column = free === -1 ? ends.length : free;
    ends[column] = part.endMinute;
    return { ...part, column };
  });
  const minutes = ({ item }: Laned<T>) => (item.kind === "entry" ? item.endMinute - item.startMinute : 0);
  const front = laned.reduce((longest, part) => (minutes(part) > minutes(longest) ? part : longest)).column;
  const moved = (column: number) => (column === front ? 0 : column < front ? column + 1 : column);
  return { laned: laned.map((part) => ({ ...part, column: moved(part.column) })), lanes: ends.length };
}

/** Whether two items need their lanes at the same time. One of no length still takes its place at its start. */
const together = (a: Timed, b: Timed) => a.startMinute === b.startMinute || (a.startMinute < b.endMinute && b.startMinute < a.endMinute);

/** Moves each item past the first `kept` lanes into one of those that is free for all its time, if there is one. */
function fillKept<T extends BlockEntry>(laned: readonly Laned<T>[], kept: number): Laned<T>[] {
  const out = [...laned];
  out.forEach((late, i) => {
    if (late.column < kept) return;
    const free = Array.from({ length: kept }, (_, column) => column).find((column) => !out.some((l) => l.column === column && together(l, late)));
    if (free !== undefined) out[i] = { ...late, column: free };
  });
  return out;
}

/** Gives the running timer one of the first `kept` lanes: it swaps with the last of them. */
function keepTimer<T extends BlockEntry>(laned: readonly Laned<T>[], kept: number): readonly Laned<T>[] {
  const timer = laned.find(({ item }) => item.kind === "entry" && item.block.running)?.column ?? 0;
  if (timer < kept) return laned;
  const swapped = (column: number) => (column === timer ? kept - 1 : column === kept - 1 ? timer : column);
  return laned.map((part) => ({ ...part, column: swapped(part.column) }));
}

/** Step 4. All lanes when each gets the minimum width; else the first ones that fit beside a "+N" chip, which stands for what has no room in them. */
function fitLanes<T extends BlockEntry>(cluster: readonly Laned<T>[], width: number): Placed<T>[] {
  const { laned, lanes } = assignLanes(cluster);
  const place = (item: Item<T>, column: number, columns: number, reservedPx: number): Placed<T> => ({ ...item, column, columns, reservedPx, insetMinutes: 0 });
  if (lanes === 1 || lanes <= Math.floor(width / MIN_LANE_PX)) return laned.map((l) => place(l.item, l.column, lanes, 0));
  const kept = Math.max(1, Math.floor((width - CHIP_PX) / MIN_LANE_PX));
  const filled = fillKept(keepTimer(laned, kept), kept);
  const hidden = filled.filter((l) => l.column >= kept).flatMap((l) => blocksOf(l.item)).sort(byStart);
  return [...filled.filter((l) => l.column < kept).map((l) => place(l.item, l.column, kept, CHIP_PX)), place(stackOf("lanes", hidden), kept, kept, CHIP_PX)];
}

/** Where a placed item is across the column, in pixels. */
function across({ column, columns, reservedPx }: Placed<BlockEntry>, width: number): { left: number; right: number } {
  const lane = (width - reservedPx) / columns;
  return { left: lane * column, right: column === columns ? width : lane * (column + 1) };
}

/** Step 5. How many minutes at the top of `item` lie under earlier boxes in the same place across. Boxes side by side share only an edge. */
function insetOf(item: Placed<BlockEntry>, earlier: readonly Placed<BlockEntry>[], { minMinutes, width }: ArrangeOptions): number {
  const { left, right } = across(item, width);
  const over = earlier.filter((e) => {
    const box = across(e, width);
    return box.left < right - 1 && left < box.right - 1 && reaches(e, item, minMinutes);
  });
  return Math.max(0, ...over.map((e) => drawnEnd(e, minMinutes) - item.startMinute));
}

/**
 * What to draw for a day's blocks at one zoom level and column width. Positions and heights stay the entry's own times.
 * An entry is inside a stack only when it is finished, under 15 minutes and too low to draw apart, or when its lane would
 * be too narrow; every other one is drawn, with a line of text that no other box covers.
 */
export function arrange<T extends BlockEntry>(blocks: readonly DayBlock<T>[], options: ArrangeOptions): Placed<T>[] {
  const items = gatherShorts(blocks, options.minMinutes);
  const laned = items.map((item) => ({ item, column: 0, startMinute: item.startMinute, endMinute: laneEnd(item, items, options.minMinutes) }));
  const placed = clusters(laned).flatMap((cluster) => fitLanes(cluster, options.width));
  return placed.map((item, i) => ({ ...item, insetMinutes: insetOf(item, placed.slice(0, i), options) }));
}

/**
 * Seconds per local day, the way the tracker counts them: a whole entry on the day it started, a running timer left out
 * (it counts once it is stopped). It is the tracker's own grouping, so the two can't drift apart.
 */
export function dayTotals(entries: readonly BlockEntry[], { timeZone, now }: Options): Map<string, number> {
  const finished = entries.filter((e) => e.endedAt !== null);
  const weeks = groupEntriesByWeekAndDay(finished, { timeZone, weekStartsOn: 1, now });
  return new Map(weeks.flatMap((w) => w.days).map((d) => [d.date, d.totalSeconds]));
}
