/**
 * Time zone aware day, week and range helpers. Pure: no DB, no React, never reads the
 * server's local time zone. Every function takes the IANA `timeZone` explicitly.
 *
 * Civil dates ("2026-03-08") are plain strings and are manipulated with UTC calendar
 * arithmetic, so they are immune to DST. Only the conversion between a civil date and a
 * real instant goes through the zone.
 */
import { formatInTimeZone, getTimezoneOffset } from "date-fns-tz";

/** 0 = Sunday, 1 = Monday, … 6 = Saturday (same as date-fns). */
export type WeekStart = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** The calendar still starts its weeks here until it reads the user's week start (CLK-230). */
export const DEFAULT_WEEK_STARTS_ON: WeekStart = 1;

export type ZoneOptions = { timeZone: string; weekStartsOn: WeekStart };

/** A half-open interval of instants: `start` inclusive, `end` exclusive. */
export type InstantRange = { start: Date; end: Date };

export type RangePresetName =
  | "today"
  | "yesterday"
  | "thisWeek"
  | "lastWeek"
  | "thisMonth"
  | "lastMonth"
  | "thisYear"
  | "last30Days";

export const RANGE_PRESET_NAMES: readonly RangePresetName[] = [
  "today",
  "yesterday",
  "thisWeek",
  "lastWeek",
  "thisMonth",
  "lastMonth",
  "thisYear",
  "last30Days",
];

// ---- civil date helpers (UTC calendar math on "YYYY-MM-DD" strings) ----

type Ymd = { y: number; m: number; d: number };

function parseYmd(date: string): Ymd {
  const [y, m, d] = date.split("-").map(Number);
  return { y, m, d };
}

function toUtcMs({ y, m, d }: Ymd): number {
  return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms: number): string {
  const dt = new Date(ms);
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

const DAY_MS = 86_400_000;

/** Add (or subtract) calendar days to a civil date. */
export function addDays(date: string, days: number): string {
  return fromUtcMs(toUtcMs(parseYmd(date)) + days * DAY_MS);
}

function addMonths(date: string, months: number): string {
  const { y, m } = parseYmd(date);
  const idx = y * 12 + (m - 1) + months;
  return fromUtcMs(Date.UTC(Math.floor(idx / 12), idx % 12, 1));
}

function weekday(date: string): number {
  return new Date(toUtcMs(parseYmd(date))).getUTCDay();
}

/** Civil date of the first day of the week containing `date`. */
export function startOfWeekDate(date: string, weekStartsOn: WeekStart): string {
  return addDays(date, -((weekday(date) - weekStartsOn + 7) % 7));
}

// ---- instant <-> civil date ----

/** The civil date ("YYYY-MM-DD") of an instant in `timeZone`. */
export function localDate(instant: Date, timeZone: string): string {
  return formatInTimeZone(instant, timeZone, "yyyy-MM-dd");
}

export function localClock(instant: Date, timeZone: string): string {
  return formatInTimeZone(instant, timeZone, "HH:mm");
}

export function localDateTime(instant: Date, timeZone: string): string {
  return formatInTimeZone(instant, timeZone, "yyyy-MM-dd'T'HH:mm:ss");
}

/**
 * "YYYY-MM-DD HH:mm" of instants in `timeZone`, for writing many at once: it builds one `Intl` formatter, where calling
 * `localDate` and `localClock` per instant took most of a 50,000-row export's time.
 */
export function createStamper(timeZone: string): (instant: Date) => string {
  const format = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return (instant) => {
    const part: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
    for (const { type, value } of format.formatToParts(instant)) part[type] = value;
    return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`;
  };
}

const MINUTE_MS = 60_000;

/**
 * The first instant of a civil date in `timeZone`. Handles zones where local midnight does
 * not exist (e.g. America/Havana spring forward skips 00:00–01:00): the day then starts at
 * the first instant that is on that date. If midnight happens twice, the first one wins.
 *
 * Built on `Intl` offsets only (not on parsing local strings), so it gives the same answer
 * whatever the host's own time zone is.
 */
export function startOfLocalDay(date: string, timeZone: string): Date {
  const wallMs = toUtcMs(parseYmd(date)); // the date's midnight, pretending the zone is UTC
  // Offsets either side of the date; at most one DST change fits in between.
  const before = getTimezoneOffset(timeZone, new Date(wallMs - DAY_MS));
  const after = getTimezoneOffset(timeZone, new Date(wallMs + DAY_MS));
  const guesses = [wallMs - before, wallMs - after].filter(
    (ms) => getTimezoneOffset(timeZone, new Date(ms)) === wallMs - ms,
  );
  // No guess is consistent when midnight falls in a DST gap: use the pre-gap offset.
  let ms = guesses.length > 0 ? Math.min(...guesses) : wallMs - before;
  // Land exactly on the first instant of the date (transitions are on minute boundaries).
  for (let i = 0; i < 24 * 60 && localDate(new Date(ms - MINUTE_MS), timeZone) === date; i++) ms -= MINUTE_MS;
  for (let i = 0; i < 24 * 60 && localDate(new Date(ms), timeZone) < date; i++) ms += MINUTE_MS;
  return new Date(ms);
}

function range(startDate: string, endDate: string, timeZone: string): InstantRange {
  return { start: startOfLocalDay(startDate, timeZone), end: startOfLocalDay(endDate, timeZone) };
}

/** The local day containing `instant`, as UTC instants. A DST day is 23h or 25h long. */
export function dayRange(instant: Date, timeZone: string): InstantRange {
  const day = localDate(instant, timeZone);
  return range(day, addDays(day, 1), timeZone);
}

/** The local week containing `instant`, as UTC instants. */
export function weekRange(instant: Date, { timeZone, weekStartsOn }: ZoneOptions): InstantRange {
  const start = startOfWeekDate(localDate(instant, timeZone), weekStartsOn);
  return range(start, addDays(start, 7), timeZone);
}

/**
 * Named date ranges relative to `now`, as UTC instants of the local boundaries.
 * `last30Days` is the 30 local days ending with today (today included).
 */
export function rangePreset(
  name: RangePresetName,
  { now, timeZone, weekStartsOn }: ZoneOptions & { now: Date },
): InstantRange {
  const today = localDate(now, timeZone);
  const tomorrow = addDays(today, 1);
  const { y, m } = parseYmd(today);
  const monthStart = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  switch (name) {
    case "today":
      return range(today, tomorrow, timeZone);
    case "yesterday":
      return range(addDays(today, -1), today, timeZone);
    case "thisWeek": {
      const start = startOfWeekDate(today, weekStartsOn);
      return range(start, addDays(start, 7), timeZone);
    }
    case "lastWeek": {
      const start = startOfWeekDate(today, weekStartsOn);
      return range(addDays(start, -7), start, timeZone);
    }
    case "thisMonth":
      return range(monthStart, addMonths(monthStart, 1), timeZone);
    case "lastMonth":
      return range(addMonths(monthStart, -1), monthStart, timeZone);
    case "thisYear":
      return range(`${String(y).padStart(4, "0")}-01-01`, `${String(y + 1).padStart(4, "0")}-01-01`, timeZone);
    case "last30Days":
      return range(addDays(today, -29), tomorrow, timeZone);
  }
}
