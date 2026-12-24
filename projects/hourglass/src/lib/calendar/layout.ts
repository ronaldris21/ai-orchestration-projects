/**
 * Where an entry is drawn in a day column, and how overlapping entries share the column. Pure: no DB, no React.
 *
 * Positions are wall-clock minutes since local midnight (0 to 1440), because the grid's hour rows are wall-clock hours. On
 * a daylight saving day an entry's drawn height can differ from its real length by an hour; its duration label never does,
 * because it comes from the stored seconds.
 */
import { formatInTimeZone } from "date-fns-tz";
import { addDays, groupEntriesByWeekAndDay, localDate, startOfLocalDay } from "@/lib/time";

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
  /** The lane inside the group of entries that overlap, and how many lanes that group has. */
  column: number;
  columns: number;
  running: boolean;
  continuesFromPrevious: boolean;
  continuesToNext: boolean;
  /** True on the first part of an entry only, so an entry across midnight has its duration written once. */
  showsDuration: boolean;
};

/** The shortest a block is drawn: room for a line of text and a 24px target. It changes the drawing only, never the lanes. */
export const MIN_BLOCK_PX = 24;
/** Two starts in one lane closer than this would cover the first block's line of text. */
const LABEL_PX = 14;
/** Where the grid opens when the range has nothing to show and today is not in it. */
const DEFAULT_OPEN_MINUTE = 7 * 60;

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

/**
 * Splits parts into clusters that truly intersect (directly or through a chain), then gives each part the first lane of
 * its cluster that is free at its start. Entries that only touch share a lane. Every part of a cluster shares its lane
 * count, so widths line up.
 */
function assignColumns<T extends BlockEntry>(parts: Part<T>[]): DayBlock<T>[] {
  const sorted = [...parts].sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute || a.entry.id.localeCompare(b.entry.id));
  const out: DayBlock<T>[] = [];
  let cluster: DayBlock<T>[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -Infinity;
  const close = () => {
    for (const b of cluster) b.columns = laneEnds.length;
    out.push(...cluster);
    cluster = [];
    laneEnds = [];
  };
  for (const part of sorted) {
    if (part.startMinute >= clusterEnd) close();
    let column = laneEnds.findIndex((end) => end <= part.startMinute);
    if (column === -1) column = laneEnds.length;
    laneEnds[column] = part.endMinute;
    clusterEnd = Math.max(clusterEnd, part.endMinute);
    cluster.push({ ...part, column, columns: 1 });
  }
  close();
  return out;
}

type Span = { startMinute: number; endMinute: number; column: number; columns: number };
/**
 * What a day column draws: a block; `fold`, several blocks of one lane too close together to label one by one; or `more`,
 * the lanes that do not fit the column's width. Both open a list.
 */
export type ColumnItem<T extends BlockEntry> = (Span & { kind: "block"; block: DayBlock<T> }) | (Span & { kind: "fold" | "more"; blocks: DayBlock<T>[] });

const asItem = <T extends BlockEntry>(block: DayBlock<T>): ColumnItem<T> => ({ kind: "block", block, startMinute: block.startMinute, endMinute: block.endMinute, column: block.column, columns: block.columns });

const grouped = <T extends BlockEntry>(kind: "fold" | "more", blocks: DayBlock<T>[], column: number, columns: number): ColumnItem<T> => ({
  kind,
  blocks,
  column,
  columns,
  startMinute: Math.min(...blocks.map((b) => b.startMinute)),
  endMinute: Math.max(...blocks.map((b) => b.endMinute)),
});

/** Runs of one lane's blocks whose starts are each closer than `minGap` minutes to the one before. */
function runs<T extends BlockEntry>(blocks: DayBlock<T>[], minGap: number): DayBlock<T>[][] {
  const out: DayBlock<T>[][] = [];
  const open = new Map<string, DayBlock<T>[]>();
  for (const block of blocks) {
    const lane = `${block.column}/${block.columns}`;
    const run = open.get(lane);
    if (run && block.startMinute - run[run.length - 1]!.startMinute < minGap) run.push(block);
    else {
      const next = [block];
      open.set(lane, next);
      out.push(next);
    }
  }
  return out;
}

/** Turns one day's blocks (in start order) into what is drawn at this scale and width. */
export function arrangeColumn<T extends BlockEntry>(blocks: readonly DayBlock<T>[], { maxLanes, pxPerMinute }: { maxLanes: number; pxPerMinute: number }): ColumnItem<T>[] {
  const lanes = Math.max(2, maxLanes);
  const overflows = (b: DayBlock<T>) => b.columns > lanes && b.column >= lanes - 1;
  const kept = blocks.filter((b) => !overflows(b)).map((b) => (b.columns > lanes ? { ...b, columns: lanes } : b));
  const items = runs(kept, LABEL_PX / pxPerMinute).map((run) => (run.length === 1 ? asItem(run[0]!) : grouped("fold", run, run[0]!.column, run[0]!.columns)));
  // One "+N" per cluster: hidden blocks that intersect, directly or through each other, share it.
  let hidden: DayBlock<T>[] = [];
  const flush = () => {
    if (hidden.length) items.push(grouped("more", hidden, lanes - 1, lanes));
    hidden = [];
  };
  for (const block of blocks.filter(overflows)) {
    if (hidden.length && block.startMinute >= Math.max(...hidden.map((b) => b.endMinute))) flush();
    hidden.push(block);
  }
  flush();
  return items.sort((a, b) => a.startMinute - b.startMinute || a.column - b.column);
}

/**
 * The minute the grid opens at: the earlier of an hour before now (when today is shown) and the first entry that starts
 * in the range. The carried-over part of an overnight entry counts only when nothing else does.
 */
export function openMinute(blocks: readonly { startMinute: number; continuesFromPrevious: boolean }[], nowMinute: number | null): number {
  const own = blocks.filter((b) => !b.continuesFromPrevious);
  const marks = (own.length ? own : blocks).map((b) => b.startMinute);
  if (nowMinute !== null) marks.push(nowMinute - 60);
  return marks.length ? Math.max(0, Math.floor(Math.min(...marks))) : DEFAULT_OPEN_MINUTE;
}

export type Share = { color: string | null; seconds: number };

/** Each day's tracked seconds by project color, largest first, counted like `dayTotals`. */
export function dayShares(entries: readonly (BlockEntry & { project?: { color: string } | null })[], { timeZone }: { timeZone: string }): Map<string, Share[]> {
  const days = new Map<string, Map<string | null, number>>();
  for (const entry of entries) {
    if (entry.endedAt === null || entry.durationSeconds === null) continue;
    const date = localDate(entry.startedAt, timeZone);
    const colors = days.get(date) ?? new Map<string | null, number>();
    const color = entry.project?.color ?? null;
    days.set(date, colors.set(color, (colors.get(color) ?? 0) + entry.durationSeconds));
  }
  return new Map([...days].map(([date, colors]) => [date, [...colors].map(([color, seconds]) => ({ color, seconds })).sort((a, b) => b.seconds - a.seconds)]));
}

/** The blocks of the local day `date` ("YYYY-MM-DD"): every entry that has time on it, clipped to the day, in column order. */
export function layoutDay<T extends BlockEntry>(entries: readonly T[], date: string, options: Options): DayBlock<T>[] {
  const parts = entries.flatMap((e) => partOnDay(e, date, options) ?? []);
  return assignColumns(parts);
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
