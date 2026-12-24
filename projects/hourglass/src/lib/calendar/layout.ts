/**
 * Where entries are drawn in a day column. Pure: no DB, no React.
 *
 * Positions are wall-clock minutes since local midnight (0 to 1440), because the grid's hour rows are wall-clock hours. On
 * a daylight saving day an entry's drawn height can differ from its real length by an hour; its duration label never does,
 * because it comes from the stored seconds.
 *
 * A block's top and height are its real minutes; only a block shorter than `minMinutes` (24px at the current zoom) is drawn
 * taller. Side-by-side lanes come from real intervals that intersect. What the taller box of a short entry would hide is
 * either shifted (its label moves down) or, when less than a target would be left of it, listed with it in one group.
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
export type Part<T extends BlockEntry> = {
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

/** The lane an item starts in, how many lanes its cluster has, how many it covers, and how much of its top is under the item above. */
type Placement = { column: number; columns: number; span: number; coveredMinutes: number };

export type DayBlock<T extends BlockEntry> = Part<T> & Placement & { kind: "entry" };

/** Entries drawn as one button that lists them: short ones that would hide each other, or lanes too narrow to read. */
export type DayGroup<T extends BlockEntry> = Placement & { kind: "group"; reason: "short" | "lanes"; parts: Part<T>[]; startMinute: number; endMinute: number };

export type DayItem<T extends BlockEntry> = DayBlock<T> | DayGroup<T>;

/** The shortest a block is drawn at one pixel per minute: 24px, the smallest target (WCAG 2.5.8). */
export const MIN_BLOCK_MINUTES = 24;

const DAY_MINUTES = 1440;

type Zone = { timeZone: string; now: Date };

export type LayoutOptions = Zone & {
  /** The minutes a 24px box stands for at the current zoom. */
  minMinutes?: number;
  /** How many lanes fit side by side and stay readable. */
  maxColumns?: number;
};

/** Minutes since local midnight on the wall clock: 0 to 1440, fractions for seconds. */
export function minuteOfDay(instant: Date, timeZone: string): number {
  const [h, m, s] = formatInTimeZone(instant, timeZone, "HH:mm:ss").split(":").map(Number) as [number, number, number];
  return h * 60 + m + s / 60;
}

function wallMinute(instant: Date, dayEnd: Date, timeZone: string): number {
  return instant.getTime() >= dayEnd.getTime() ? DAY_MINUTES : minuteOfDay(instant, timeZone);
}

function partOnDay<T extends BlockEntry>(entry: T, date: string, { timeZone, now }: Zone): Part<T> | null {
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

type Span = { startMinute: number; endMinute: number };

/** Where a box ends on screen: its real end, or 24px below its start when it is shorter than that. */
const boxEnd = (s: Span, minMinutes: number) => Math.max(s.endMinute, s.startMinute + minMinutes);

/** Runs of parts whose boxes touch each other, directly or through a chain. `sorted` is by start. */
function clusters<T extends BlockEntry>(sorted: Part<T>[], minMinutes: number): Part<T>[][] {
  const out: Part<T>[][] = [];
  let end = -Infinity;
  for (const part of sorted) {
    if (part.startMinute >= end) out.push([]);
    out[out.length - 1]!.push(part);
    end = Math.max(end, boxEnd(part, minMinutes));
  }
  return out;
}

/** Each part takes the first lane whose last entry has really ended, so entries that only touch share a lane. */
function lanes<T extends BlockEntry>(cluster: Part<T>[]): Part<T>[][] {
  const out: Part<T>[][] = [];
  for (const part of cluster) {
    const free = out.find((lane) => lane[lane.length - 1]!.endMinute <= part.startMinute);
    if (free) free.push(part);
    else out.push([part]);
  }
  return out;
}

type Run<T extends BlockEntry> = Span & { parts: Part<T>[]; coveredMinutes: number };

/** A lane as drawn: a part that would keep less than 24px below the box above it joins that box. */
function runs<T extends BlockEntry>(lane: Part<T>[], minMinutes: number): Run<T>[] {
  const out: Run<T>[] = [];
  let bottom = -Infinity;
  for (const part of lane) {
    const last = out[out.length - 1];
    if (last && part.startMinute < bottom && boxEnd(part, minMinutes) - bottom < minMinutes) {
      last.parts.push(part);
      last.endMinute = Math.max(last.endMinute, part.endMinute);
    } else {
      out.push({ parts: [part], startMinute: part.startMinute, endMinute: part.endMinute, coveredMinutes: Math.max(0, bottom - part.startMinute) });
    }
    bottom = boxEnd(out[out.length - 1]!, minMinutes);
  }
  return out;
}

function toItem<T extends BlockEntry>(run: Run<T>, place: Omit<Placement, "coveredMinutes">): DayItem<T> {
  const { parts, startMinute, endMinute, coveredMinutes } = run;
  if (parts.length === 1) return { kind: "entry", ...parts[0]!, ...place, coveredMinutes };
  return { kind: "group", reason: "short", parts, startMinute, endMinute, ...place, coveredMinutes };
}

const boxesMeet = (a: Span, b: Span, minMinutes: number) => a.startMinute < boxEnd(b, minMinutes) && b.startMinute < boxEnd(a, minMinutes);

/** The lanes of one cluster, each item spreading over the lanes to its right that are free while it is drawn. */
function placeCluster<T extends BlockEntry>(cluster: Part<T>[], minMinutes: number): DayItem<T>[] {
  const columns = lanes(cluster).map((lane) => runs(lane, minMinutes));
  return columns.flatMap((column, i) =>
    column.map((run) => {
      let span = 1;
      while (i + span < columns.length && !columns[i + span]!.some((other) => boxesMeet(run, other, minMinutes))) span += 1;
      return toItem(run, { column: i, columns: columns.length, span });
    }),
  );
}

const partsOf = <T extends BlockEntry>(item: DayItem<T>): Part<T>[] => (item.kind === "group" ? item.parts : [item]);

const byStart = (a: Span, b: Span) => a.startMinute - b.startMinute;

/** Keeps `maxColumns - 1` lanes and lists what was in the others in chips that take the last lane. */
function capLanes<T extends BlockEntry>(items: DayItem<T>[], maxColumns: number, minMinutes: number): DayItem<T>[] {
  if (!items.length || items[0]!.columns <= maxColumns) return items;
  const shown = maxColumns - 1;
  const hidden = items.filter((i) => i.column >= shown).sort(byStart);
  const chips: DayGroup<T>[] = [];
  for (const item of hidden) {
    const last = chips[chips.length - 1];
    if (last && item.startMinute < boxEnd(last, minMinutes)) {
      last.parts.push(...partsOf(item));
      last.endMinute = Math.max(last.endMinute, item.endMinute);
    } else {
      const { startMinute, endMinute } = item;
      chips.push({ kind: "group", reason: "lanes", parts: [...partsOf(item)], startMinute, endMinute, column: shown, columns: maxColumns, span: 1, coveredMinutes: 0 });
    }
  }
  const kept = items
    .filter((i) => i.column < shown)
    .map((i) => {
      const end = chips.some((chip) => boxesMeet(i, chip, minMinutes)) ? shown : maxColumns;
      return { ...i, columns: maxColumns, span: Math.min(i.span, end - i.column) };
    });
  return [...kept, ...chips];
}

/** The items of the local day `date` ("YYYY-MM-DD"): every entry that has time on it, clipped to the day, in start order. */
export function layoutDay<T extends BlockEntry>(entries: readonly T[], date: string, options: LayoutOptions): DayItem<T>[] {
  const { minMinutes = MIN_BLOCK_MINUTES, maxColumns = Infinity } = options;
  const parts = entries
    .flatMap((e) => partOnDay(e, date, options) ?? [])
    .sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute || a.entry.id.localeCompare(b.entry.id));
  return clusters(parts, minMinutes)
    .flatMap((cluster) => capLanes(placeCluster(cluster, minMinutes), maxColumns, minMinutes))
    .sort((a, b) => a.startMinute - b.startMinute || a.column - b.column);
}

const OPEN_WITHOUT_ENTRIES = 7 * 60;

/** Where the grid opens: the earlier of an hour before now (when today is shown) and the first entry that starts in the range. */
export function openingMinute<T extends BlockEntry>(days: readonly { date: string; items: DayItem<T>[] }[], today: string, nowMinute: number): number {
  const starts = days.flatMap((d) => d.items.flatMap(partsOf)).filter((p) => !p.continuesFromPrevious).map((p) => p.startMinute);
  if (days.some((d) => d.date === today)) starts.push(Math.max(0, nowMinute - 60));
  return starts.length ? Math.min(...starts) : OPEN_WITHOUT_ENTRIES;
}

/** The entries wholly above and wholly below the visible minutes, and the start of the nearest one each way. */
export function offscreen<T extends BlockEntry>(items: readonly DayItem<T>[], view: { from: number; to: number; minMinutes: number }) {
  const count = (list: DayItem<T>[]) => list.reduce((n, i) => n + partsOf(i).length, 0);
  const above = items.filter((i) => boxEnd(i, view.minMinutes) <= view.from);
  const below = items.filter((i) => i.startMinute >= view.to);
  return {
    above: count(above),
    aboveStart: above.length ? Math.max(...above.map((i) => i.startMinute)) : null,
    below: count(below),
    belowStart: below.length ? Math.min(...below.map((i) => i.startMinute)) : null,
  };
}

/**
 * Seconds per local day, the way the tracker counts them: a whole entry on the day it started, a running timer left out
 * (it counts once it is stopped). It is the tracker's own grouping, so the two can't drift apart.
 */
export function dayTotals(entries: readonly BlockEntry[], { timeZone, now }: Zone): Map<string, number> {
  const finished = entries.filter((e) => e.endedAt !== null);
  const weeks = groupEntriesByWeekAndDay(finished, { timeZone, weekStartsOn: 1, now });
  return new Map(weeks.flatMap((w) => w.days).map((d) => [d.date, d.totalSeconds]));
}
