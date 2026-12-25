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
  /** The column inside the group of entries that overlap, and how many columns that group has. */
  column: number;
  columns: number;
  running: boolean;
  continuesFromPrevious: boolean;
  continuesToNext: boolean;
  /** True on the first part of an entry only, so an entry across midnight has its duration written once. */
  showsDuration: boolean;
};

/** The shortest a block is drawn, in pixels: room for one line of text, and the smallest target WCAG 2.5.8 allows. */
export const MIN_BLOCK_PX = 24;
/** The narrowest a lane beside another entry may get, in pixels. */
export const MIN_LANE_PX = 48;
/** The width of the "+N" chip beside the lanes of a column that cannot hold them all: a chip, not a lane. */
export const CHIP_PX = 32;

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

type Part<T extends BlockEntry> = Omit<DayBlock<T>, "column" | "columns">;

function partOnDay<T extends BlockEntry>(entry: T, date: string, { timeZone, now }: Options): Part<T> | null {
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

/** Runs of parts whose times intersect, directly or through a chain. Parts that only touch are in different runs. */
function clusters<P extends { startMinute: number; endMinute: number }>(sorted: readonly P[]): P[][] {
  const out: P[][] = [];
  let end = -Infinity;
  for (const part of sorted) {
    if (part.startMinute >= end) out.push([]);
    out[out.length - 1]!.push(part);
    end = Math.max(end, part.endMinute);
  }
  return out;
}

/** Gives each part of a cluster the first column that is free at its start. The whole cluster shares the column count. */
function assignColumns<T extends BlockEntry>(cluster: Part<T>[]): DayBlock<T>[] {
  const ends: number[] = [];
  const placed = cluster.map((part) => {
    let column = ends.findIndex((end) => end <= part.startMinute);
    if (column === -1) column = ends.length;
    ends[column] = part.endMinute;
    return { ...part, column };
  });
  return placed.map((p) => ({ ...p, columns: ends.length }));
}

const byStart = <T extends BlockEntry>(a: Part<T>, b: Part<T>) => a.startMinute - b.startMinute || b.endMinute - a.endMinute || a.entry.id.localeCompare(b.entry.id);

/** The blocks of the local day `date` ("YYYY-MM-DD"): every entry that has time on it, clipped to the day, in column order. */
export function layoutDay<T extends BlockEntry>(entries: readonly T[], date: string, options: Options): DayBlock<T>[] {
  const parts = entries.flatMap((e) => partOnDay(e, date, options) ?? []);
  return clusters(parts.sort(byStart)).flatMap(assignColumns);
}

/** One thing drawn in a day column: an entry's block, or a stack standing for entries there is no room to draw one by one. */
export type Placed<T extends BlockEntry> = {
  startMinute: number;
  endMinute: number;
  column: number;
  columns: number;
  /** Pixels kept free of lanes at the right of the column, for the "+N" chip. The chip is the box at `column === columns`. */
  reservedPx: number;
  /** Minutes at the top of the box that a short neighbour above covers: the text starts below them. */
  insetMinutes: number;
} & ({ kind: "entry"; block: DayBlock<T> } | { kind: "stack"; reason: "short" | "lanes"; blocks: DayBlock<T>[] });

type ArrangeOptions = {
  /** How many minutes MIN_BLOCK_PX is at the current zoom: a shorter entry is drawn this tall. */
  minMinutes: number;
  /** The column's width in pixels. */
  width: number;
};

/** Where a box ends on screen: a short one is drawn down to the minimum height. */
const drawnEnd = (p: { startMinute: number; endMinute: number }, minMinutes: number) => Math.max(p.endMinute, p.startMinute + minMinutes);

const span = (blocks: readonly { startMinute: number; endMinute: number }[]) => ({
  startMinute: Math.min(...blocks.map((b) => b.startMinute)),
  endMinute: Math.max(...blocks.map((b) => b.endMinute)),
});

const asEntry = <T extends BlockEntry>(block: DayBlock<T>, columns: number): Placed<T> => ({
  kind: "entry",
  block,
  startMinute: block.startMinute,
  endMinute: block.endMinute,
  column: block.column,
  columns,
  reservedPx: 0,
  insetMinutes: 0,
});

const blocksOf = <T extends BlockEntry>(item: Placed<T>): DayBlock<T>[] => (item.kind === "entry" ? [item.block] : item.blocks);

/**
 * A cluster wider than the column can show keeps the lanes that fit beside a narrow "+N" chip, which stands for the rest.
 * With no room for a lane and the chip, the whole cluster is one stack.
 */
function fitLanes<T extends BlockEntry>(cluster: DayBlock<T>[], width: number): Placed<T>[] {
  const lanes = cluster[0]!.columns;
  if (lanes === 1 || lanes <= Math.floor(width / MIN_LANE_PX)) return cluster.map((b) => asEntry(b, lanes));
  const kept = Math.max(0, Math.floor((width - CHIP_PX) / MIN_LANE_PX));
  const hidden = cluster.filter((b) => b.column >= kept);
  const reservedPx = kept > 0 ? CHIP_PX : 0;
  return [
    ...cluster.filter((b) => b.column < kept).map((b) => ({ ...asEntry(b, kept), reservedPx })),
    { kind: "stack", reason: "lanes", blocks: hidden, ...span(hidden), column: kept, columns: Math.max(1, kept), reservedPx, insetMinutes: 0 },
  ];
}

type Unit<T extends BlockEntry> = { items: Placed<T>[]; bottom: number; short: boolean };

const unitOf = <T extends BlockEntry>(items: Placed<T>[], minMinutes: number): Unit<T> => ({
  items,
  bottom: Math.max(...items.map((i) => drawnEnd(i, minMinutes))),
  short: items.every((i) => i.endMinute - i.startMinute < minMinutes),
});

/**
 * Puts `next` below `above` when the minimum height of a short entry reaches into it, although their times do not
 * intersect. A box with room to spare starts its text lower; when both are too short for that, they become one stack.
 * Returns the merged stack, or null when `next` stays its own unit.
 */
function settle<T extends BlockEntry>(above: Unit<T>, next: Placed<T>[], minMinutes: number): Unit<T> | null {
  const covered = next.filter((i) => i.startMinute < above.bottom);
  if (covered.length === 0) return null;
  if (covered.every((i) => drawnEnd(i, minMinutes) - above.bottom >= minMinutes)) {
    for (const item of covered) item.insetMinutes = above.bottom - item.startMinute;
    return null;
  }
  if (!above.short) return null;
  const blocks = [...above.items, ...next].flatMap(blocksOf);
  return unitOf([{ kind: "stack", reason: "short", blocks, ...span(blocks), column: 0, columns: 1, reservedPx: 0, insetMinutes: 0 }], minMinutes);
}

/**
 * What to draw for a day's blocks at one zoom level and column width. Positions and heights stay the entry's own times;
 * only entries with no room (too many lanes, or short ones back to back) are gathered into a stack that opens a list.
 */
export function arrange<T extends BlockEntry>(blocks: readonly DayBlock<T>[], { minMinutes, width }: ArrangeOptions): Placed<T>[] {
  const units: Unit<T>[] = [];
  for (const cluster of clusters(blocks)) {
    const items = fitLanes(cluster, width);
    const above = units[units.length - 1];
    const merged = above && settle(above, items, minMinutes);
    if (merged) units[units.length - 1] = merged;
    else units.push(unitOf(items, minMinutes));
  }
  return units.flatMap((u) => u.items);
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
