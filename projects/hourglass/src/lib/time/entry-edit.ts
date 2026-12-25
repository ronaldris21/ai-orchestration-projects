import { formatInTimeZone } from "date-fns-tz";
import { parseDuration } from "./duration";
import { formatClock, parseClock, typedEndDate } from "./manual-entry";
import { type ClockText, missingTime, wallInstants } from "./wall-time";
import { addDays, localDate, localDateTime } from "./zone";

/** The fields of an entry's time editor, as the user types them: the start's local date and two local clocks. */
export type RangeFields = { date: string; start: string; end: string };
export type EntrySpan = { startedAt: Date; endedAt: Date };
export type TimeEdit = { ok: true; startAt: Date; endAt: Date } | { ok: false; error: string; field?: "start" | "end" };

const fail = (error: string): TimeEdit => ({ ok: false, error });
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EARLIEST_YEAR = 2000;
const LATEST_YEAR = 2099;
const DAY_MS = 86_400_000;
/** From this length, a typed end that lengthens an entry already past midnight is asked about: a slip must not save 23 hours in silence. */
const LONG_OVERNIGHT_MS = DAY_MS / 2;

const STRETCHES = "That would make the entry 24 hours or longer. Type its duration instead.";
const END_BEFORE_START = "End time must be after start time. For an entry that runs past midnight, type its duration instead.";

export const rangeFields = (span: EntrySpan, timeZone: string): RangeFields => ({
  date: localDate(span.startedAt, timeZone),
  start: formatInTimeZone(span.startedAt, timeZone, "HH:mm"),
  end: formatInTimeZone(span.endedAt, timeZone, "HH:mm"),
});

/** Calendar days from one `YYYY-MM-DD` to another. */
const daysFrom = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** Days between the start's local date and the end's, in the entry as saved. */
const savedOffset = (span: EntrySpan, timeZone: string): number => daysFrom(localDate(span.startedAt, timeZone), localDate(span.endedAt, timeZone));

const sameClock = (text: string, original: Date, timeZone: string): boolean => {
  const minutes = parseClock(text);
  return minutes !== null && formatClock(minutes) === formatInTimeZone(original, timeZone, "HH:mm");
};

type Named = { date: string; minutes: number; text: string; original: Date; after?: Date };

/**
 * A time left alone on its own day keeps the saved instant, second occurrence included. Else a time that happens twice
 * takes the first occurrence after `after`, else the first. Undefined when the day skips it.
 */
function instantOf({ date, minutes, text, original, after }: Named, timeZone: string): Date | undefined {
  const untouched = sameClock(text, original, timeZone);
  if (untouched && date === localDate(original, timeZone)) return original;
  const seconds = untouched ? formatInTimeZone(original, timeZone, "ss") : "00";
  const both = wallInstants(date, `${formatClock(minutes)}:${seconds}`, timeZone);
  return both.find((at) => after && at > after) ?? both[0];
}

const clockMinutes = (date: Date, timeZone: string): number => parseClock(formatInTimeZone(date, timeZone, "HH:mm")) ?? 0;

/** True when keeping the saved end's day would stretch an entry shorter than 24 hours to 24 hours or more (by the clocks, so DST does not matter). */
function stretchesPastADay(fields: RangeFields, days: number, original: EntrySpan, timeZone: string): boolean {
  if (days === 0) return false;
  const was = savedOffset(original, timeZone) * 1440 + clockMinutes(original.endedAt, timeZone) - clockMinutes(original.startedAt, timeZone);
  const now = days * 1440 + (parseClock(fields.end) ?? 0) - (parseClock(fields.start) ?? 0);
  return was < 1440 && now >= 1440;
}

function orderProblem(startAt: Date, endAt: Date): string | null {
  const years = [startAt, endAt].map((d) => d.getUTCFullYear());
  if (Math.min(...years) < EARLIEST_YEAR || Math.max(...years) > LATEST_YEAR) return "Times must be between the years 2000 and 2099.";
  return endAt.getTime() <= startAt.getTime() ? END_BEFORE_START : null;
}

/** How many days after `fields.date` the saved end falls (the editor's "+N" hint); 0 for fields that give no date or, with a typed end, no range. */
export function editedEndOffset(fields: RangeFields, original: EntrySpan, timeZone: string): number {
  if (!DATE.test(fields.date)) return 0;
  if (sameClock(fields.end, original.endedAt, timeZone)) return savedOffset(original, timeZone);
  const range = editEntryRange(fields, original, timeZone);
  return range.ok ? daysFrom(fields.date, localDate(range.endAt, timeZone)) : 0;
}

/**
 * The length in seconds to ask "ends the next day?" about before a Save, else null (CLK-432). As the Add form does, it
 * asks about a typed end that falls on the next day; an entry that already ran past midnight is asked about only when the
 * Save makes it `LONG_OVERNIGHT_MS` or longer, and longer than it was. An end left alone is never asked about.
 */
export function overnightSeconds(fields: RangeFields, range: { startAt: Date; endAt: Date }, original: EntrySpan, timeZone: string): number | null {
  if (sameClock(fields.end, original.endedAt, timeZone) || localDate(range.endAt, timeZone) <= fields.date) return null;
  const length = range.endAt.getTime() - range.startAt.getTime();
  const usual = length < LONG_OVERNIGHT_MS || length <= original.endedAt.getTime() - original.startedAt.getTime();
  if (savedOffset(original, timeZone) > 0 && usual) return null;
  return length / 1000;
}

/**
 * The instants for the time editor's fields. A date change keeps both local clocks, so the length follows the clocks,
 * not the number of hours between the old instants. An End the user left alone keeps the saved day offset (so a 25 or 49
 * hour entry survives a save or a date change) and is an error when that puts it before the start. A typed one is read as
 * the Add form reads it: earlier than the start means the next day. A start change never turns an entry under 24 hours
 * into one of 24 hours or more.
 */
export function editEntryRange(fields: RangeFields, original: EntrySpan, timeZone: string, clockText?: ClockText): TimeEdit {
  if (!DATE.test(fields.date) || addDays(fields.date, 0) !== fields.date) return fail("Pick a date.");
  const missing = (field: "start" | "end", date: string, minutes: number): TimeEdit => ({ ok: false, error: missingTime(date, formatClock(minutes), timeZone, clockText), field });
  const start = parseClock(fields.start);
  if (start === null) return fail("Enter a start time like 09:00.");
  const startAt = instantOf({ date: fields.date, minutes: start, text: fields.start, original: original.startedAt }, timeZone);
  if (!startAt) return missing("start", fields.date, start);
  const end = parseClock(fields.end);
  if (end === null) return fail("Enter an end time like 17:00.");
  const endDate = sameClock(fields.end, original.endedAt, timeZone)
    ? addDays(fields.date, savedOffset(original, timeZone))
    : typedEndDate({ date: fields.date, timeZone }, start, end, startAt);
  const endAt = instantOf({ date: endDate, minutes: end, text: fields.end, original: original.endedAt, after: startAt }, timeZone);
  if (!endAt) return missing("end", endDate, end);
  const problem = orderProblem(startAt, endAt);
  if (problem) return fail(problem);
  if (stretchesPastADay(fields, daysFrom(fields.date, endDate), original, timeZone)) return fail(STRETCHES);
  return { ok: true, startAt, endAt };
}

/** The times a Save changes. One that is left out stays as the server has it. */
export type MovedTimes = { startAt?: Date; endAt?: Date };

/**
 * `range` without the times the entry already has, or null when it has both. A range that becomes a day or more (a 25
 * hour day typed from its first hour to its last) is sent whole: the server refuses one side that makes one (CLK-418).
 * An entry that already is that long sends only what moved, as any other.
 */
export function movedTimes({ startAt, endAt }: { startAt: Date; endAt: Date }, entry: EntrySpan): MovedTimes | null {
  const movedStart = startAt.getTime() !== entry.startedAt.getTime();
  const movedEnd = endAt.getTime() !== entry.endedAt.getTime();
  if (!movedStart && !movedEnd) return null;
  const becomesADay = endAt.getTime() - startAt.getTime() >= 86_400_000 && entry.endedAt.getTime() - entry.startedAt.getTime() < 86_400_000;
  if (becomesADay) return { startAt, endAt };
  return { ...(movedStart && { startAt }), ...(movedEnd && { endAt }) };
}

/** The running timer's new start, from a `datetime-local` value. Left alone it keeps its instant; a doubled time takes the first occurrence. */
export function editStartTime(value: string, original: Date, timeZone: string, clockText?: ClockText): { ok: true; startAt: Date } | { ok: false; error: string } {
  if (value === localDateTime(original, timeZone)) return { ok: true, startAt: original };
  const [date = "", clock = ""] = value.split("T");
  if (Number.isNaN(Date.parse(`${date}T${clock}Z`))) return { ok: false, error: "Enter a date and time." };
  const [startAt] = wallInstants(date, clock, timeZone);
  return startAt ? { ok: true, startAt } : { ok: false, error: missingTime(date, clock, timeZone, clockText) };
}

/** A typed duration (any `parseDuration` form) keeps the start and moves the end. */
export function editEntryDuration(original: EntrySpan, text: string): TimeEdit {
  const parsed = parseDuration(text);
  if (!parsed.ok) return fail(parsed.message);
  if (parsed.seconds === 0) return fail("The entry must be longer than zero.");
  return { ok: true, startAt: original.startedAt, endAt: new Date(original.startedAt.getTime() + parsed.seconds * 1000) };
}
