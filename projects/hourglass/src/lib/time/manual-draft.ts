import { formatDuration, parseDuration } from "./duration";
import { editManualField, EMPTY, endDayOffset, formatClock, isCivilDate, manualEntryRange, parseClock, planManualSubmit, typedSeconds, type ManualField, type ManualFields, type ManualSubmit } from "./manual-entry";
import { type ClockText, missingTime, wallInstants } from "./wall-time";
import { addDays, localClock, localDate, startOfLocalDay } from "../dates/zone";

/** The manual bar: what it shows, and which of it the user set, so that a duration alone can mean "ending now" (CLK-220). */
export type ManualDraft = {
  fields: ManualFields;
  /** The day the entry starts on. */
  date: string;
  own: { start: boolean; end: boolean; date: boolean };
  /** `duration` while the length on show is one the user typed, else the clock field that last set it. */
  edited: ManualField;
  /** The instant the entry ends, while its start is counted back from it. Null while it runs from the start field. */
  endsAt: Date | null;
  /** The day a typed end falls in a clock change's gap, so there is nothing to count back from. */
  missingOn?: string;
};
export type ManualEdit = { field: ManualField | "date"; value: string };
export type ManualClock = { now: Date; timeZone: string };

/** An untouched bar. `keptDate` is a date the user picked for the previous entry: the field still shows it. */
export function newManualDraft({ now, timeZone }: ManualClock, zeroDuration: string, keptDate?: string): ManualDraft {
  const time = localClock(now, timeZone);
  return {
    fields: { start: time, end: time, duration: zeroDuration },
    date: keptDate ?? localDate(now, timeZone),
    own: { start: false, end: false, date: keptDate !== undefined },
    edited: "start",
    endsAt: null,
  };
}

/** A typed duration survives an edit of one clock field as long as the user never set the other one, which follows instead. */
export function editManualDraft(draft: ManualDraft, { field, value }: ManualEdit, clock: ManualClock): ManualDraft {
  if (field === "date") return follow({ ...draft, date: value, own: { ...draft.own, date: true } }, clock);
  if (field === "duration") return follow({ ...draft, edited: field, fields: { ...draft.fields, duration: value } }, clock);
  const own = { ...draft.own, [field]: true };
  const other = field === "start" ? own.end : own.start;
  if (!other && draft.edited === "duration" && parseDuration(draft.fields.duration).ok) {
    return follow({ ...draft, own, fields: { ...draft.fields, [field]: value } }, clock);
  }
  return follow({ ...draft, own, edited: field, fields: { ...draft.fields, [field]: value } }, clock);
}

/** Equal clocks the user did not both type are an empty span: only a typed pair can mean the whole repeated hour. */
const emptyClocks = ({ fields, own, edited }: ManualDraft): boolean => edited !== "duration" && !(own.start && own.end) && parseClock(fields.start) === parseClock(fields.end);

/** Fills in what follows: the duration from typed clocks, or from a typed duration the end after the user's start, else the start before their end or now. */
function follow(edit: ManualDraft, clock: ManualClock): ManualDraft {
  const draft = { ...edit, missingOn: undefined };
  if (draft.edited === "duration" && draft.fields.duration === "" && !draft.own.start) return emptied(draft, clock);
  if (draft.edited === "duration") {
    const duration = parseDuration(draft.fields.duration);
    if (!duration.ok) return { ...draft, endsAt: null };
    if (!draft.own.start) return countBack(draft, duration.seconds, clock);
  }
  const day = { date: draft.date, timeZone: clock.timeZone };
  const fields = editManualField(draft.fields, draft.edited, draft.fields[draft.edited], day);
  return { ...draft, fields: emptyClocks(draft) ? { ...fields, duration: formatDuration(0) } : fields, endsAt: null };
}

/** The start, `seconds` before the end. A date the bar works out on the way stops counting as the user's. */
function countBack(draft: ManualDraft, seconds: number, clock: ManualClock): ManualDraft {
  const pinned = draft.own.date && draft.date !== localDate(clock.now, clock.timeZone);
  const endsAt = endInstant(draft, seconds, pinned, clock);
  if (!(endsAt instanceof Date)) return { ...draft, endsAt: null, missingOn: endsAt?.missingOn };
  const startAt = new Date(endsAt.getTime() - seconds * 1000);
  const end = draft.own.end ? draft.fields.end : localClock(endsAt, clock.timeZone);
  const fields = { ...draft.fields, start: localClock(startAt, clock.timeZone), end };
  if (pinned) return { ...draft, endsAt, fields };
  return { ...draft, endsAt, fields, date: localDate(startAt, clock.timeZone), own: { ...draft.own, date: false } };
}

/** With the duration emptied, what was counted back from it goes back to the untouched now and today. */
function emptied(draft: ManualDraft, clock: ManualClock): ManualDraft {
  const blank = newManualDraft(clock, "", draft.own.date ? draft.date : undefined);
  const end = draft.own.end ? draft.fields.end : blank.fields.end;
  return { ...draft, date: blank.date, fields: { ...blank.fields, end }, endsAt: null };
}

/**
 * The user's end, or now, on today. On a date the user picked, which is the day the entry starts, the end moves to
 * however many days later the duration needs. Now stays an instant: in a repeated DST hour a clock time can't say which.
 */
function endInstant(draft: ManualDraft, seconds: number, pinned: boolean, { now, timeZone }: ManualClock): Date | { missingOn: string } | null {
  const { fields, date, own } = draft;
  const thisMinute = new Date(now.getTime() - (now.getTime() % 60_000));
  if (!own.end && !pinned) return thisMinute;
  const end = parseClock(own.end ? fields.end : localClock(thisMinute, timeZone));
  if (end === null || (pinned && !isCivilDate(date))) return null;
  const on = (day: string) => wallInstants(day, formatClock(end), timeZone)[0];
  if (!pinned) return on(localDate(now, timeZone)) ?? { missingOn: localDate(now, timeZone) };
  return onPickedDay(on, { date, end, seconds, typedEnd: own.end }, timeZone);
}

function onPickedDay(on: (day: string) => Date | undefined, { date, end, seconds, typedEnd }: { date: string; end: number; seconds: number; typedEnd: boolean }, timeZone: string): Date | { missingOn: string } {
  const guess = addDays(date, Math.max(0, Math.ceil((seconds - end * 60) / 86_400)));
  // A clock change can push the start off the picked day, so the days either side are tried too, earliest first.
  const fits = [addDays(guess, -1), guess, addDays(guess, 1)].map(on).find((at) => at && localDate(new Date(at.getTime() - seconds * 1000), timeZone) === date);
  if (fits) return fits;
  if (typedEnd) return on(guess) ?? { missingOn: guess };
  return new Date(startOfLocalDay(date, timeZone).getTime() + seconds * 1000);
}

/** The day the entry would be saved on: the date field's, unless a counted-back start can't fall on the day picked. */
export function manualDraftDate({ date, fields, endsAt }: ManualDraft, timeZone: string): string {
  const duration = parseDuration(fields.duration);
  return endsAt && duration.ok ? localDate(new Date(endsAt.getTime() - duration.seconds * 1000), timeZone) : date;
}

/** The `+1` next to the end: how many days after the start it falls. */
export function manualDraftDayOffset(draft: ManualDraft, timeZone: string): number {
  const { fields, date, endsAt, edited } = draft;
  const days = (end: Date, from: string) => Math.round((Date.parse(localDate(end, timeZone)) - Date.parse(from)) / 86_400_000);
  if (endsAt) return days(endsAt, manualDraftDate(draft, timeZone));
  const range = manualEntryRange(fields, date, timeZone, { edited });
  return range.ok ? days(range.endAt, date) : endDayOffset(fields);
}

type PlanOptions = { timeZone: string; overnightConfirmed: boolean; clockText?: ClockText };

function endError({ fields, date, missingOn }: ManualDraft, { timeZone, clockText }: PlanOptions): ManualSubmit {
  const end = parseClock(fields.end);
  if (end === null) return { kind: "error", error: "Enter an end time like 17:00." };
  const length = typedSeconds(fields.duration, date);
  if (!length.ok) return { kind: "error", error: length.error };
  return missingOn ? { kind: "error", error: missingTime(missingOn, formatClock(end), timeZone, clockText), field: "end" } : { kind: "error", error: "Pick a date." };
}

export function planManualDraft(draft: ManualDraft, options: PlanOptions): ManualSubmit {
  const { fields, date, own, edited, endsAt } = draft;
  const { timeZone, overnightConfirmed, clockText } = options;
  if (!endsAt) {
    if (emptyClocks(draft)) return { kind: "error", error: EMPTY };
    const countsFromEnd = edited === "duration" && own.end && !own.start;
    return countsFromEnd ? endError(draft, options) : planManualSubmit({ fields, date, timeZone, edited, overnightConfirmed, clockText });
  }
  const length = typedSeconds(fields.duration, date);
  if (!length.ok) return { kind: "error", error: length.error };
  return { kind: "save", startAt: new Date(endsAt.getTime() - length.seconds * 1000), endAt: endsAt };
}
