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
 * The day the end clock falls on, relative to `fields.date`, re-derived on every edit: the end is read on the start's
 * date first. Only an end the user left alone keeps an overnight entry's saved day offset, and only when reading it on
 * the start's date would put it before the start. A typed end that is not after the start is never moved to the next day.
 */
function endInstant(fields: RangeFields, startAt: Date, original: EntrySpan, timeZone: string): { endAt: Date | null; days: number } {
  const sameDay = instantOf(fields.date, fields.end, original.endedAt, timeZone);
  if (!sameDay || sameDay.getTime() > startAt.getTime()) return { endAt: sameDay, days: 0 };
  const days = savedOffset(original, timeZone);
  if (days <= 0 || !sameClock(fields.end, original.endedAt, timeZone)) return { endAt: sameDay, days: 0 };
  return { endAt: instantOf(addDays(fields.date, days), fields.end, original.endedAt, timeZone), days };
}

/** How many days after `fields.date` the saved end falls (the editor's "+1" hint); 0 when the fields do not parse. */
export function editedEndOffset(fields: RangeFields, original: EntrySpan, timeZone: string): number {
  const startAt = instantOf(fields.date, fields.start, original.startedAt, timeZone);
  return startAt && DATE.test(fields.date) ? endInstant(fields, startAt, original, timeZone).days : 0;
}

/**
 * The instants for the time editor's fields. A date change keeps both local clocks, so the length follows the clocks,
 * not the number of hours between the old instants. An end that is not after the start is an error: the editor never
 * guesses a next day.
 */
export function editEntryRange(fields: RangeFields, original: EntrySpan, timeZone: string): TimeEdit {
  if (!DATE.test(fields.date) || addDays(fields.date, 0) !== fields.date) return fail("Pick a date.");
  const startAt = instantOf(fields.date, fields.start, original.startedAt, timeZone);
  if (!startAt) return fail("Enter a start time like 09:00.");
  const { endAt } = endInstant(fields, startAt, original, timeZone);
  if (!endAt) return fail("Enter an end time like 17:00.");
  const years = [startAt, endAt].map((d) => d.getUTCFullYear());
  if (Math.min(...years) < EARLIEST_YEAR || Math.max(...years) > LATEST_YEAR) return fail("Times must be between the years 2000 and 2099.");
  if (endAt.getTime() <= startAt.getTime()) return fail(END_BEFORE_START);
  return { ok: true, startAt, endAt };
}

/** A typed duration (any `parseDuration` form) keeps the start and moves the end. */
export function editEntryDuration(original: EntrySpan, text: string): TimeEdit {
  const parsed = parseDuration(text);
  if (!parsed.ok) return fail(parsed.message);
  if (parsed.seconds === 0) return fail("The entry must be longer than zero.");
  return { ok: true, startAt: original.startedAt, endAt: new Date(original.startedAt.getTime() + parsed.seconds * 1000) };
}
