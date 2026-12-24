import { fromZonedTime } from "date-fns-tz";
import { formatDuration, parseDuration } from "./duration";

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

/** Minutes from start to end on a clock, an end that is not later counting as the next day. Equal times are an empty span. */
function spanMinutes(start: number, end: number): number {
  return end === start ? 0 : (end - start + 1440) % 1440;
}

/**
 * The fields after the user edits one: start or end set the duration (an end earlier than the start is the next day),
 * a duration sets the end. A field that doesn't parse yet changes nothing else, so typing never fights the user.
 */
export function editManualField(fields: ManualFields, field: ManualField, value: string): ManualFields {
  const next = { ...fields, [field]: value };
  const start = parseClock(next.start);
  if (field === "duration") {
    const duration = parseDuration(value);
    if (start === null || !duration.ok) return next;
    return { ...next, end: formatClock(Math.floor((start * 60 + duration.seconds) / 60)) };
  }
  const end = parseClock(next.end);
  if (start === null || end === null) return next;
  return { ...next, duration: formatDuration(spanMinutes(start, end) * 60) };
}

/** How many days after the entry's date the end falls (`+1` for 22:00 → 01:00). 0 when the fields aren't usable. */
export function endDayOffset(fields: ManualFields): number {
  const start = parseClock(fields.start);
  const duration = parseDuration(fields.duration);
  if (start === null || !duration.ok) return 0;
  return Math.floor((start * 60 + duration.seconds) / DAY_SECONDS);
}

export type ManualRange = { ok: true; startAt: Date; endAt: Date } | { ok: false; error: string };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isCivilDate(date: string): boolean {
  const m = DATE.exec(date);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
}

/**
 * The instants to store for the fields on `date` in `timeZone`. The start is the date's local start time and the end is
 * start plus the duration, so the stored length is exactly what the duration says, whatever a DST change does to the clock.
 */
export function manualEntryRange(fields: ManualFields, date: string, timeZone: string): ManualRange {
  const start = parseClock(fields.start);
  if (start === null) return { ok: false, error: "Enter a start time like 09:00." };
  const duration = parseDuration(fields.duration);
  if (!duration.ok) return { ok: false, error: duration.message };
  if (duration.seconds === 0) return { ok: false, error: "The entry must be longer than zero." };
  if (!isCivilDate(date)) return { ok: false, error: "Pick a date." };
  const startAt = fromZonedTime(`${date}T${formatClock(start)}:00`, timeZone);
  return { ok: true, startAt, endAt: new Date(startAt.getTime() + duration.seconds * 1000) };
}

export type ManualSubmitInput = {
  fields: ManualFields;
  /** `duration` while the length on show is one the user typed, which is never questioned, else the clock field that set it. */
  edited: ManualField;
  date: string;
  timeZone: string;
  overnightConfirmed: boolean;
};

export type ManualSubmit =
  | { kind: "error"; error: string }
  | { kind: "confirm-overnight"; seconds: number }
  | { kind: "save"; startAt: Date; endAt: Date };

/**
 * What Add does with the fields. An end earlier than the start, typed on the clock fields, is not saved as an overnight
 * entry until the user confirms it. A duration the user typed themselves is deliberate, so it is never asked about.
 */
export function planManualSubmit({ fields, edited, date, timeZone, overnightConfirmed }: ManualSubmitInput): ManualSubmit {
  const range = manualEntryRange(fields, date, timeZone);
  if (!range.ok) return { kind: "error", error: range.error };
  const start = parseClock(fields.start);
  const end = parseClock(fields.end);
  const endsBeforeStart = start !== null && end !== null && end < start;
  if (endsBeforeStart && edited !== "duration" && !overnightConfirmed) {
    return { kind: "confirm-overnight", seconds: (range.endAt.getTime() - range.startAt.getTime()) / 1000 };
  }
  return { kind: "save", startAt: range.startAt, endAt: range.endAt };
}
