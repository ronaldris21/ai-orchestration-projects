import { fromZonedTime } from "date-fns-tz";
import { parseDuration } from "./duration";
import { editManualField, endDayOffset, formatClock, isCivilDate, manualEntryRange, parseClock, planManualSubmit, type ManualField, type ManualFields, type ManualSubmit } from "./manual-entry";
import { addDays, localClock, localDate } from "./zone";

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
  return follow({ ...draft, own, edited: field, fields: editManualField(draft.fields, field, value) }, clock);
}

/** Fills in what follows from a typed duration: the end after the user's start, else the start before their end or now. */
function follow(draft: ManualDraft, clock: ManualClock): ManualDraft {
  if (draft.edited === "duration" && draft.fields.duration === "" && !draft.own.start) return emptied(draft, clock);
  const duration = parseDuration(draft.fields.duration);
  if (draft.edited !== "duration" || !duration.ok) return { ...draft, endsAt: null };
  if (draft.own.start) return { ...draft, fields: editManualField(draft.fields, "duration", draft.fields.duration), endsAt: null };
  return countBack(draft, duration.seconds, clock);
}

/** The start, `seconds` before the end. A date the bar works out on the way stops counting as the user's. */
function countBack(draft: ManualDraft, seconds: number, clock: ManualClock): ManualDraft {
  const pinned = draft.own.date && draft.date !== localDate(clock.now, clock.timeZone);
  const endsAt = endInstant(draft, seconds, pinned, clock);
  if (!endsAt) return { ...draft, endsAt };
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
function endInstant({ fields, date, own }: ManualDraft, seconds: number, pinned: boolean, { now, timeZone }: ManualClock): Date | null {
  const thisMinute = new Date(now.getTime() - (now.getTime() % 60_000));
  if (!own.end && !pinned) return thisMinute;
  const end = parseClock(own.end ? fields.end : localClock(thisMinute, timeZone));
  if (end === null || (pinned && !isCivilDate(date))) return null;
  const day = pinned ? addDays(date, Math.max(0, Math.ceil((seconds - end * 60) / 86_400))) : localDate(now, timeZone);
  return fromZonedTime(`${day}T${formatClock(end)}:00`, timeZone);
}

/** The `+1` next to the end: how many days after the start it falls. */
export function manualDraftDayOffset({ fields, date, endsAt }: ManualDraft, timeZone: string): number {
  if (!endsAt) return endDayOffset(fields);
  return Math.round((Date.parse(localDate(endsAt, timeZone)) - Date.parse(date)) / 86_400_000);
}

export function planManualDraft({ fields, date, own, edited, endsAt }: ManualDraft, { timeZone, overnightConfirmed }: { timeZone: string; overnightConfirmed: boolean }): ManualSubmit {
  if (edited === "duration" && own.end && !own.start && parseClock(fields.end) === null) return { kind: "error", error: "Enter an end time like 17:00." };
  if (!endsAt) return planManualSubmit({ fields, date, timeZone, edited, overnightConfirmed });
  const range = manualEntryRange(fields, date, timeZone);
  if (!range.ok) return { kind: "error", error: range.error };
  return { kind: "save", startAt: new Date(endsAt.getTime() - (range.endAt.getTime() - range.startAt.getTime())), endAt: endsAt };
}
