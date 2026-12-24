/**
 * Where an entry is drawn in a day column, and how entries that share time share the column. Pure: no DB, no React.
 *
 * Positions are wall-clock minutes since local midnight (0 to 1440), because the grid's hour rows are wall-clock hours. On
 * a daylight saving day an entry's drawn height can differ from its real length by an hour; its duration label never does,
 * because it comes from the stored seconds.
 *
 * A block's top and height are its minutes. The one exception is the minimum drawn height (`minMinutes` at the current
 * zoom). Lanes come from real time only, never from that minimum, so two entries that merely follow each other never look
 * simultaneous. When the minimum box of one entry reaches into the next:
 * - the next keeps at least a minimum box of its own below: it is drawn in place, and `covered` says how much of its top
 *   is under the earlier one, so its text starts below that;
 * - otherwise neither could be read or clicked, so they become one "short" stack that lists them.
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
export type DayPart<T extends BlockEntry> = {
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

/** Where one drawn box sits: its time, its lane, and how many minutes at its top are under an earlier short box. */
type Placement = { startMinute: number; endMinute: number; column: number; columns: number; covered: number };

export type DayBlock<T extends BlockEntry> = DayPart<T> & Placement & { kind: "entry" };
/** Several entries drawn as one box: `short` ones too close to tell apart, or the `more` lanes a column has no room for. */
export type DayStack<T extends BlockEntry> = Placement & { kind: "short" | "more"; parts: DayPart<T>[] };
export type DayItem<T extends BlockEntry> = DayBlock<T> | DayStack<T>;

export type LayoutOptions = {
  /** The minimum drawn height, in minutes at the current zoom. */
  minMinutes?: number;
  /** How many lanes the column has room for (at least 2). */
  maxColumns?: number;
};

/** The minimum drawn height at the default zoom (one pixel per minute, so 24px: a line of text and a click target). */
export const MIN_BLOCK_MINUTES = 24;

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

function partOnDay<T extends BlockEntry>(entry: T, date: string, { timeZone, now }: Options): DayPart<T> | null {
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

/** Every entry that has time on the local day `date` ("YYYY-MM-DD"), clipped to the day. */
export function dayParts<T extends BlockEntry>(entries: readonly T[], date: string, options: Options): DayPart<T>[] {
  return entries.flatMap((e) => partOnDay(e, date, options) ?? []);
}

/** A box being placed: one part, or a run of short ones that share it. */
type Cell<T extends BlockEntry> = Placement & { parts: DayPart<T>[] };

type Span = { startMinute: number; endMinute: number };

const intersects = (a: Span, b: Span) => a.startMinute < b.endMinute && b.startMinute < a.endMinute;
const drawnEnd = (s: Span, min: number) => Math.max(s.endMinute, s.startMinute + min);

/** One cell per part, except where a part would be hidden under an earlier minimum-height box: it joins that box. */
function toCells<T extends BlockEntry>(parts: readonly DayPart<T>[], min: number): Cell<T>[] {
  const sorted = [...parts].sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute || a.entry.id.localeCompare(b.entry.id));
  const cells: Cell<T>[] = [];
  for (const part of sorted) {
    const cell: Cell<T> = { parts: [part], startMinute: part.startMinute, endMinute: part.endMinute, column: 0, columns: 1, covered: 0 };
    // The earlier box that reaches furthest into this one without sharing any time with it.
    const above = cells.filter((c) => !intersects(c, cell) && drawnEnd(c, min) > cell.startMinute).sort((a, b) => drawnEnd(b, min) - drawnEnd(a, min))[0];
    if (above && drawnEnd(cell, min) - drawnEnd(above, min) < min) {
      above.parts.push(part);
      above.endMinute = Math.max(above.endMinute, part.endMinute);
    } else cells.push(cell);
  }
  return cells;
}

/** Cells grouped by shared time: each group is a chain of cells that intersect. */
function clusters<T extends BlockEntry>(cells: readonly Cell<T>[]): Cell<T>[][] {
  // At the same start an instant (zero length) goes first, so it doesn't count as sharing the next entry's time.
  const instant = (c: Span) => (c.endMinute === c.startMinute ? 0 : 1);
  const sorted = [...cells].sort((a, b) => a.startMinute - b.startMinute || instant(a) - instant(b) || b.endMinute - a.endMinute);
  const out: Cell<T>[][] = [];
  let end = -Infinity;
  for (const cell of sorted) {
    if (cell.startMinute >= end) out.push([]);
    out[out.length - 1]!.push(cell);
    end = Math.max(end, cell.endMinute);
  }
  return out;
}

/** Gives each cell of a cluster the first lane that is free at its start; all of them share the lane count. */
function assignLanes<T extends BlockEntry>(cluster: Cell<T>[]): number {
  const ends: number[] = [];
  for (const cell of cluster) {
    let column = ends.findIndex((end) => end <= cell.startMinute);
    if (column === -1) column = ends.length;
    ends[column] = cell.endMinute;
    cell.column = column;
  }
  for (const cell of cluster) cell.columns = ends.length;
  return ends.length;
}

const toItem = <T extends BlockEntry>({ parts, ...place }: Cell<T>): DayItem<T> =>
  parts.length === 1 ? { ...parts[0]!, ...place, kind: "entry" } : { ...place, kind: "short", parts };

/** A cluster's items; lanes past what the column holds fold into one "more" stack in the last lane. */
function laneItems<T extends BlockEntry>(cluster: Cell<T>[], maxColumns: number): DayItem<T>[] {
  if (assignLanes(cluster) <= maxColumns) return cluster.map(toItem);
  const shown = cluster.filter((c) => c.column < maxColumns - 1);
  const hidden = cluster.filter((c) => c.column >= maxColumns - 1);
  for (const cell of shown) cell.columns = maxColumns;
  const more: DayStack<T> = {
    kind: "more",
    parts: hidden.flatMap((c) => c.parts),
    startMinute: Math.min(...hidden.map((c) => c.startMinute)),
    endMinute: Math.max(...hidden.map((c) => c.endMinute)),
    column: maxColumns - 1,
    columns: maxColumns,
    covered: 0,
  };
  return [...shown.map(toItem), more];
}

/** Whether two boxes use some of the same width: lanes as fractions of the column. */
const sharesWidth = (a: Placement, b: Placement) => a.column / a.columns < (b.column + 1) / b.columns && b.column / b.columns < (a.column + 1) / a.columns;

/** How many minutes at the top of `item` lie under an earlier minimum-height box. */
function coveredBy<T extends BlockEntry>(item: DayItem<T>, all: readonly DayItem<T>[], min: number): number {
  const over = all.filter((o) => o !== item && !intersects(o, item) && o.startMinute <= item.startMinute && sharesWidth(o, item));
  const bottom = Math.max(item.startMinute, ...over.map((o) => drawnEnd(o, min)).filter((end) => end < drawnEnd(item, min)));
  return bottom - item.startMinute;
}

/** The boxes of one day's parts, in time order. */
export function arrangeDay<T extends BlockEntry>(parts: readonly DayPart<T>[], { minMinutes = MIN_BLOCK_MINUTES, maxColumns = Infinity }: LayoutOptions = {}): DayItem<T>[] {
  const items = clusters(toCells(parts, minMinutes)).flatMap((c) => laneItems(c, Math.max(2, maxColumns)));
  for (const item of items) item.covered = coveredBy(item, items, minMinutes);
  return items.sort((a, b) => a.startMinute - b.startMinute || a.column - b.column);
}

/** The boxes of the local day `date`: every entry that has time on it, clipped to the day and arranged in lanes. */
export function layoutDay<T extends BlockEntry>(entries: readonly T[], date: string, options: Options & LayoutOptions): DayItem<T>[] {
  return arrangeDay(dayParts(entries, date, options), options);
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
