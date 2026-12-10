import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { parseDuration } from "./duration";
import { formatClock, parseClock } from "./manual-entry";
import { addDays, localDate } from "./zone";

/** The fields of an entry's time editor, as the user types them: the start's local date and two local clocks. */
export type RangeFields = { date: string; start: string; end: string };
export type EntrySpan = { startedAt: Date; endedAt: Date };
export type TimeEdit = { ok: true; startAt: Date; endAt: Date } | { ok: false; error: string };

const fail = (error: string): TimeEdit => ({ ok: false, error });
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EARLIEST_YEAR = 2000;
const LATEST_YEAR = 2099;

const STRETCHES = "That would make the entry 24 hours or longer. Type its duration instead.";
const END_BEFORE_START = "End time must be after start time. For an entry that runs past midnight, type its duration instead.";

export const rangeFields = (span: EntrySpan, timeZone: string): RangeFields => ({
  date: localDate(span.startedAt, timeZone),
  start: formatInTimeZone(span.startedAt, timeZone, "HH:mm"),
  end: formatInTimeZone(span.endedAt, timeZone, "HH:mm"),
});

/** Days between the start's local date and the end's, in the entry as saved. */
const savedOffset = (span: EntrySpan, timeZone: string): number =>
  Math.round((Date.parse(localDate(span.endedAt, timeZone)) - Date.parse(localDate(span.startedAt, timeZone))) / 86_400_000);

/** `:ss` of the local clock when `text` still reads as the minute `original` is in, else `:00`: an untouched field keeps its seconds. */
function seconds(text: string, original: Date, timeZone: string): string {
  const minutes = parseClock(text);
  const kept = formatInTimeZone(original, timeZone, "HH:mm");
  return minutes !== null && formatClock(minutes) === kept ? formatInTimeZone(original, timeZone, "ss") : "00";
}

const sameClock = (text: string, original: Date, timeZone: string): boolean => {
  const minutes = parseClock(text);
  return minutes !== null && formatClock(minutes) === formatInTimeZone(original, timeZone, "HH:mm");
};

function instantOf(date: string, text: string, original: Date, timeZone: string): Date | null {
  const minutes = parseClock(text);
  if (minutes === null) return null;
  return fromZonedTime(`${date}T${formatClock(minutes)}:${seconds(text, original, timeZone)}`, timeZone);
}

/**
 * Where the end falls, relative to `fields.date`. An End the user left alone keeps the entry's saved day offset (so a
 * 25 or 49 hour entry survives a save or a date change). An End the user typed is re-derived: it is read on the
 * start's date, so an end that is not after the start is an error and the next day is never assumed.
 */
function endInstant(fields: RangeFields, original: EntrySpan, timeZone: string): { endAt: Date | null; days: number } {
  const days = sameClock(fields.end, original.endedAt, timeZone) ? savedOffset(original, timeZone) : 0;
  return { endAt: instantOf(addDays(fields.date, days), fields.end, original.endedAt, timeZone), days };
}

const clockMinutes = (date: Date, timeZone: string): number => parseClock(formatInTimeZone(date, timeZone, "HH:mm")) ?? 0;

/** True when keeping the saved end's day would stretch an entry shorter than 24 hours to 24 hours or more (by the clocks, so DST does not matter). */
function stretchesPastADay(fields: RangeFields, days: number, original: EntrySpan, timeZone: string): boolean {
  if (days === 0) return false;
  const was = savedOffset(original, timeZone) * 1440 + clockMinutes(original.endedAt, timeZone) - clockMinutes(original.startedAt, timeZone);
  const now = days * 1440 + (parseClock(fields.end) ?? 0) - (parseClock(fields.start) ?? 0);
  return was < 1440 && now >= 1440;
}

/** How many days after `fields.date` the saved end falls (the editor's "+N" hint); 0 for a typed end or fields that do not parse. */
export function editedEndOffset(fields: RangeFields, original: EntrySpan, timeZone: string): number {
  return DATE.test(fields.date) ? endInstant(fields, original, timeZone).days : 0;
}

/**
 * The instants for the time editor's fields. A date change keeps both local clocks, so the length follows the clocks,
 * not the number of hours between the old instants. An end that is not after the start is an error: the editor never
 * guesses a next day. A start change never turns an entry under 24 hours into one of 24 hours or more.
 */
export function editEntryRange(fields: RangeFields, original: EntrySpan, timeZone: string): TimeEdit {
  if (!DATE.test(fields.date) || addDays(fields.date, 0) !== fields.date) return fail("Pick a date.");
  const startAt = instantOf(fields.date, fields.start, original.startedAt, timeZone);
  if (!startAt) return fail("Enter a start time like 09:00.");
  const { endAt, days } = endInstant(fields, original, timeZone);
  if (!endAt) return fail("Enter an end time like 17:00.");
  const years = [startAt, endAt].map((d) => d.getUTCFullYear());
  if (Math.min(...years) < EARLIEST_YEAR || Math.max(...years) > LATEST_YEAR) return fail("Times must be between the years 2000 and 2099.");
  if (endAt.getTime() <= startAt.getTime()) return fail(END_BEFORE_START);
  if (stretchesPastADay(fields, days, original, timeZone)) return fail(STRETCHES);
  return { ok: true, startAt, endAt };
}

/** A typed duration (any `parseDuration` form) keeps the start and moves the end. */
export function editEntryDuration(original: EntrySpan, text: string): TimeEdit {
  const parsed = parseDuration(text);
  if (!parsed.ok) return fail(parsed.message);
  if (parsed.seconds === 0) return fail("The entry must be longer than zero.");
  return { ok: true, startAt: original.startedAt, endAt: new Date(original.startedAt.getTime() + parsed.seconds * 1000) };
}
