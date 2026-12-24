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

/** A zero-length entry still takes an instant, so two logged at the same second sit side by side. */
const INSTANT = 1 / 60;
const laneEnd = (p: { startMinute: number; endMinute: number }) => Math.max(p.endMinute, p.startMinute + INSTANT);

/**
 * Splits parts into groups that truly overlap (directly or through a chain), then gives each part the first column of its
 * group that is free at its start. Entries that only touch never make a group, however short they are (CLK-236). Every
 * part of a group shares the group's column count, so widths line up.
 */
function assignColumns<T extends BlockEntry>(parts: Part<T>[]): DayBlock<T>[] {
  const sorted = [...parts].sort((a, b) => a.startMinute - b.startMinute || laneEnd(b) - laneEnd(a) || a.entry.id.localeCompare(b.entry.id));
  const out: DayBlock<T>[] = [];
  let group: DayBlock<T>[] = [];
  let columnEnds: number[] = [];
  let groupEnd = -Infinity;
  const close = () => {
    for (const b of group) b.columns = columnEnds.length;
    out.push(...group);
    group = [];
    columnEnds = [];
  };
  for (const part of sorted) {
    if (part.startMinute >= groupEnd) close();
    let column = columnEnds.findIndex((end) => end <= part.startMinute);
    if (column === -1) column = columnEnds.length;
    columnEnds[column] = laneEnd(part);
    groupEnd = Math.max(groupEnd, laneEnd(part));
    group.push({ ...part, column, columns: 1 });
  }
  close();
  return out;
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
