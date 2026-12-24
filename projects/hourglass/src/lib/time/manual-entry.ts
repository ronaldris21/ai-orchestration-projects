import { formatDuration, parseDuration } from "./duration";
import { type ClockText, missingTime, wallInstants } from "./wall-time";
import { addDays, localClock, localDate } from "./zone";

/** The three linked fields of the manual-entry bar, as the user typed them. */
export type ManualFields = { start: string; end: string; duration: string };
export type ManualField = keyof ManualFields;

const DAY_SECONDS = 86_400;
const pad2 = (n: number): string => String(n).padStart(2, "0");

/** `9`, `09:00`, `9:05`, `900`, `2200` → minutes since local midnight, or null when it isn't a time of day. */
export function parseClock(text: string): number | null {
  const t = text.trim();
  let h: number;
  let m: number;
  const colon = /^(\d{1,2}):(\d{1,2})$/.exec(t);
  if (colon) [h, m] = [Number(colon[1]), Number(colon[2])];
  else if (/^\d{1,2}$/.test(t)) [h, m] = [Number(t), 0];
  else if (/^\d{3,4}$/.test(t)) [h, m] = [Number(t.slice(0, -2)), Number(t.slice(-2))];
  else return null;
  return h < 24 && m < 60 ? h * 60 + m : null;
}

export function formatClock(minutes: number): string {
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`;
}

/** The day the clock fields are read on. */
export type ManualDay = { date: string; timeZone: string };
/** A day without clock changes: plain clock arithmetic. */
const ANY_DAY: ManualDay = { date: "2000-01-01", timeZone: "UTC" };

type ClockSpan = { ok: true; startAt: Date; endAt: Date } | { ok: false; error: string; field: "start" | "end" };

/**
 * The instants two clock times name on `date`. The start takes its first occurrence; the end takes the first one after
 * the start, on the next day when it reads earlier and that day has none left. Equal times are an empty span.
 */
function clockSpan({ date, timeZone }: ManualDay, start: number, end: number, text?: ClockText): ClockSpan {
  const missing = (field: "start" | "end", day: string, minutes: number): ClockSpan => ({ ok: false, error: missingTime(day, formatClock(minutes), timeZone, text), field });
  const [startAt] = wallInstants(date, formatClock(start), timeZone);
  if (!startAt) return missing("start", date, start);
  const sameDay = wallInstants(date, formatClock(end), timeZone);
  const later = sameDay.find((at) => at > startAt);
  if (later) return { ok: true, startAt, endAt: later };
  if (end >= start) return sameDay.length ? { ok: true, startAt, endAt: startAt } : missing("end", date, end);
  const [next] = wallInstants(addDays(date, 1), formatClock(end), timeZone);
  return next ? { ok: true, startAt, endAt: next } : missing("end", addDays(date, 1), end);
}

/**
 * The fields after the user edits one: start or end set the duration to the time that really passes between them on
 * `day`, a duration sets the clock it ends at. A field that doesn't parse yet, or a time the day skips, changes nothing
 * else, so typing never fights the user.
 */
export function editManualField(fields: ManualFields, field: ManualField, value: string, day: ManualDay = ANY_DAY): ManualFields {
  const next = { ...fields, [field]: value };
  const on = isCivilDate(day.date) ? day : ANY_DAY;
  const start = parseClock(next.start);
  if (field === "duration") {
    const duration = parseDuration(value);
    const [startAt] = start === null ? [] : wallInstants(on.date, formatClock(start), on.timeZone);
    if (!startAt || !duration.ok) return next;
    return { ...next, end: localClock(new Date(startAt.getTime() + duration.seconds * 1000), on.timeZone) };
  }
  const end = parseClock(next.end);
  if (start === null || end === null) return next;
  const span = clockSpan(on, start, end);
  return span.ok ? { ...next, duration: formatDuration((span.endAt.getTime() - span.startAt.getTime()) / 1000) } : next;
}

/** How many days after the entry's date the end falls (`+1` for 22:00 → 01:00). 0 when the fields aren't usable. */
export function endDayOffset(fields: ManualFields): number {
  const start = parseClock(fields.start);
  const duration = parseDuration(fields.duration);
  if (start === null || !duration.ok) return 0;
  return Math.floor((start * 60 + duration.seconds) / DAY_SECONDS);
}

/** `field` names the clock field holding a time the day skips. */
export type ManualRange = { ok: true; startAt: Date; endAt: Date } | { ok: false; error: string; field?: "start" | "end" };
export type RangeOptions = { edited?: ManualField; clockText?: ClockText };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isCivilDate(date: string): boolean {
  const m = DATE.exec(date);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
}

const EMPTY = "The entry must be longer than zero.";

/** The length the duration field asks for on `date`, or why it can't be saved. */
export function typedSeconds(text: string, date: string): { ok: true; seconds: number } | { ok: false; error: string } {
  const duration = parseDuration(text);
  if (!duration.ok) return { ok: false, error: duration.message };
  if (duration.seconds === 0) return { ok: false, error: EMPTY };
  return isCivilDate(date) ? duration : { ok: false, error: "Pick a date." };
}

type Reading = { fields: ManualFields; date: string; start: number; timeZone: string; clockText?: ClockText };

/** A typed duration, exact from the start. */
function durationRange({ fields, date, start, timeZone, clockText }: Reading): ManualRange {
  const length = typedSeconds(fields.duration, date);
  if (!length.ok) return length;
  const [startAt] = wallInstants(date, formatClock(start), timeZone);
  if (!startAt) return { ok: false, error: missingTime(date, formatClock(start), timeZone, clockText), field: "start" };
  return { ok: true, startAt, endAt: new Date(startAt.getTime() + length.seconds * 1000) };
}

/** Typed clock fields, both stored as typed. */
function typedClocksRange({ fields, date, start, timeZone, clockText }: Reading): ManualRange {
  const end = parseClock(fields.end);
  if (end === null) return { ok: false, error: "Enter an end time like 17:00." };
  if (!isCivilDate(date)) return { ok: false, error: "Pick a date." };
  const span = clockSpan({ date, timeZone }, start, end, clockText);
  return span.ok && span.endAt <= span.startAt ? { ok: false, error: EMPTY } : span;
}

/**
 * The instants to store for the fields on `date` in `timeZone`. A duration the user typed (the default) is stored
 * exactly, from the start. When they typed the clock fields, both times are stored as typed and the length is whatever
 * really passes between them.
 */
export function manualEntryRange(fields: ManualFields, date: string, timeZone: string, { edited = "duration", clockText }: RangeOptions = {}): ManualRange {
  const start = parseClock(fields.start);
  if (start === null) return { ok: false, error: "Enter a start time like 09:00." };
  const range = edited === "duration" ? durationRange : typedClocksRange;
  return range({ fields, date, start, timeZone, clockText });
}

export type ManualSubmitInput = {
  fields: ManualFields;
  /** `duration` while the length on show is one the user typed, which is never questioned, else the clock field that set it. */
  edited: ManualField;
  date: string;
  timeZone: string;
  overnightConfirmed: boolean;
  clockText?: ClockText;
};

export type ManualSubmit =
  | { kind: "error"; error: string; field?: "start" | "end" }
  | { kind: "confirm-overnight"; seconds: number }
  | { kind: "save"; startAt: Date; endAt: Date };

/**
 * What Add does with the fields. An end on the next day, typed on the clock fields, is not saved as an overnight entry
 * until the user confirms it. A duration the user typed themselves is deliberate, so it is never asked about.
 */
export function planManualSubmit({ fields, edited, date, timeZone, overnightConfirmed, clockText }: ManualSubmitInput): ManualSubmit {
  const range = manualEntryRange(fields, date, timeZone, { edited, clockText });
  if (!range.ok) return { kind: "error", error: range.error, field: range.field };
  if (edited !== "duration" && localDate(range.endAt, timeZone) > date && !overnightConfirmed) {
    return { kind: "confirm-overnight", seconds: (range.endAt.getTime() - range.startAt.getTime()) / 1000 };
  }
  return { kind: "save", startAt: range.startAt, endAt: range.endAt };
}
