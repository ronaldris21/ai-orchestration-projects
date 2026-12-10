import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { parseDuration } from "./duration";
import { formatClock, parseClock } from "./manual-entry";
import { addDays, localDate } from "./zone";

/** The fields of an entry's time editor, as the user types them: the start's local date, two clocks and the end's day offset. */
export type RangeFields = { date: string; start: string; end: string; endDayOffset: number };
export type EntrySpan = { startedAt: Date; endedAt: Date };
export type TimeEdit = { ok: true; startAt: Date; endAt: Date } | { ok: false; error: string };

const fail = (error: string): TimeEdit => ({ ok: false, error });
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EARLIEST_YEAR = 2000;
const LATEST_YEAR = 2099;

export const rangeFields = (span: EntrySpan, timeZone: string): RangeFields => {
  const date = localDate(span.startedAt, timeZone);
  const days = (Date.parse(localDate(span.endedAt, timeZone)) - Date.parse(date)) / 86_400_000;
  return {
    date,
    start: formatInTimeZone(span.startedAt, timeZone, "HH:mm"),
    end: formatInTimeZone(span.endedAt, timeZone, "HH:mm"),
    endDayOffset: Math.round(days),
  };
};

/** `:ss` of the local clock when `text` still reads as the minute `original` is in, else `:00`: an untouched field keeps its seconds. */
function seconds(text: string, original: Date, timeZone: string): string {
  const minutes = parseClock(text);
  const kept = formatInTimeZone(original, timeZone, "HH:mm");
  return minutes !== null && formatClock(minutes) === kept ? formatInTimeZone(original, timeZone, "ss") : "00";
}

function instantOf(date: string, text: string, original: Date, timeZone: string): Date | null {
  const minutes = parseClock(text);
  if (minutes === null) return null;
  return fromZonedTime(`${date}T${formatClock(minutes)}:${seconds(text, original, timeZone)}`, timeZone);
}

/**
 * The instants for the time editor's fields. A date change keeps both local clocks (and an overnight end its day
 * offset), so the length follows the clocks, not the number of hours between the old instants. An end that is not after
 * the start is an error: the editor never guesses a next day.
 */
export function editEntryRange(fields: RangeFields, original: EntrySpan, timeZone: string): TimeEdit {
  if (!DATE.test(fields.date) || addDays(fields.date, 0) !== fields.date) return fail("Pick a date.");
  const startAt = instantOf(fields.date, fields.start, original.startedAt, timeZone);
  if (!startAt) return fail("Enter a start time like 09:00.");
  const endAt = instantOf(addDays(fields.date, fields.endDayOffset), fields.end, original.endedAt, timeZone);
  if (!endAt) return fail("Enter an end time like 17:00.");
  const years = [startAt, endAt].map((d) => d.getUTCFullYear());
  if (Math.min(...years) < EARLIEST_YEAR || Math.max(...years) > LATEST_YEAR) return fail("Times must be between the years 2000 and 2099.");
  if (endAt.getTime() <= startAt.getTime()) return fail("End time must be after start time.");
  return { ok: true, startAt, endAt };
}

/** A typed duration (any `parseDuration` form) keeps the start and moves the end. */
export function editEntryDuration(original: EntrySpan, text: string): TimeEdit {
  const parsed = parseDuration(text);
  if (!parsed.ok) return fail(parsed.message);
  if (parsed.seconds === 0) return fail("The entry must be longer than zero.");
  return { ok: true, startAt: original.startedAt, endAt: new Date(original.startedAt.getTime() + parsed.seconds * 1000) };
}
