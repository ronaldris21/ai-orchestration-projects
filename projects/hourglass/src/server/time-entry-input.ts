import "server-only";
// Input validation for src/server/time-entries.ts (owner: CLK-4). Pure: no database, no request context, so the rules
// are unit-tested on their own. Every timestamp is cut to the whole second, which keeps duration_seconds exact.
import { z } from "zod";
import { billableWithProject } from "@/lib/billable";
import { boundedDate, line, multiline } from "@/lib/input";
import { MAX_DESCRIPTION_LENGTH, stripBidiControls } from "@/lib/text";

export { MAX_DESCRIPTION_LENGTH };
export const MAX_ENTRY_SECONDS = 999 * 60 * 60;
/** Entry times must fall in [EARLIEST_ENTRY_TIME, LATEST_ENTRY_TIME). The database checks the floor too. */
export const EARLIEST_ENTRY_TIME = new Date("2000-01-01T00:00:00Z");
export const LATEST_ENTRY_TIME = new Date("2100-01-01T00:00:00Z");
/** The widest range listEntries serves in one call. */
export const MAX_LIST_RANGE_DAYS = 366;

/** Drops milliseconds: stored times are whole seconds. */
export function toWholeSecond(d: Date): Date {
  return new Date(Math.floor(d.getTime() / 1000) * 1000);
}

/** Whole seconds from start to end. Both are whole-second dates in practice, so this is exact. */
export function secondsBetween(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 1000);
}

/** Why a start/end pair is not a valid entry, or null when it is. */
export function rangeProblem(start: Date, end: Date, opts: { maxSeconds?: number } = {}): string | null {
  if (end.getTime() <= start.getTime()) return "End time must be after start time.";
  const max = opts.maxSeconds ?? MAX_ENTRY_SECONDS;
  if (secondsBetween(start, end) > max) return "An entry can't be longer than 999 hours.";
  return null;
}

/**
 * Why a running timer can't have this start, given the database clock `now`, or null. Same 999-hour limit as a stopped
 * entry, so stopping it can never store more than 999 hours.
 */
export function runningProblem(start: Date, now: Date): string | null {
  if (start.getTime() > now.getTime()) return "A running timer can't start in the future.";
  if (secondsBetween(start, now) > MAX_ENTRY_SECONDS) return "A running timer can't be longer than 999 hours.";
  return null;
}

const isDate = (v: unknown): v is Date => v instanceof Date;

const DESCRIPTION_TOO_LONG = `Description can be at most ${MAX_DESCRIPTION_LENGTH} characters.`;
/** The raw bound leaves room for the bidi controls and edge spaces that are removed before the real limit. */
const description = multiline(4 * MAX_DESCRIPTION_LENGTH, DESCRIPTION_TOO_LONG)
  .transform(stripBidiControls)
  .pipe(z.string().trim().max(MAX_DESCRIPTION_LENGTH, DESCRIPTION_TOO_LONG));

/** The dates any request may name: wider than what an entry stores, so a list or calendar window can cross that edge. */
export const inputDate = boundedDate(new Date("1970-01-01T00:00:00Z"), new Date("2101-12-31T23:59:59Z"), "Enter a date between 1970 and 2101.");

/**
 * An instant: an ISO 8601 string that carries its offset ("Z" or "+02:00"), or a Date (server actions pass Dates
 * through intact). A string without an offset is rejected, since its time zone would be a guess.
 */
export const instant = z
  .union([
    z.date({ error: "Enter a valid date and time." }),
    z.iso.datetime({ offset: true, error: "Use an ISO 8601 date and time with a UTC offset, e.g. 2026-12-05T09:00:00+01:00." }).max(64),
  ])
  .transform((v) => toWholeSecond(typeof v === "string" ? new Date(v) : v))
  .pipe(inputDate);

/** An instant that can be stored on an entry: from 2000 up to (not including) 2100. */
export const entryInstant = instant.refine((d) => d.getTime() >= EARLIEST_ENTRY_TIME.getTime() && d.getTime() < LATEST_ENTRY_TIME.getTime(), {
  message: "Times must be between the years 2000 and 2099.",
});

export const MAX_TAGS_PER_ENTRY = 50;
export const TOO_MANY_TAGS = `An entry can have at most ${MAX_TAGS_PER_ENTRY} tags.`;
const projectId = z.uuid().nullable();
const tagIds = z
  .array(z.uuid())
  .max(MAX_TAGS_PER_ENTRY, TOO_MANY_TAGS)
  .transform((ids) => [...new Set(ids)]);

/**
 * The billable flag of a write. An explicit value wins. Otherwise `newProject`, a project picked on a new entry or on one
 * that had none (null for every other write), can turn it on (see billableWithProject).
 */
export function resolveBillable(a: { explicit: boolean | undefined; current: boolean; newProject: { billableByDefault: boolean } | null }): boolean {
  return a.explicit ?? billableWithProject(a.current, a.newProject);
}

export const startTimerInput = z.strictObject({
  description: description.default(""),
  billable: z.boolean().optional(),
  projectId: projectId.default(null),
  tagIds: tagIds.default([]),
});

export const createEntryInput = z
  .strictObject({
    /** Made by the browser, one per entry the person means to add, so that the server knows a repeat (CLK-423). */
    id: z.uuid().optional(),
    description: description.default(""),
    startAt: entryInstant,
    endAt: entryInstant,
    billable: z.boolean().optional(),
    projectId: projectId.default(null),
    tagIds: tagIds.default([]),
    /** The caller has seen the overlap or future-start question (CLK-184) and wants the entry saved as it is. */
    confirmed: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (!isDate(v.startAt) || !isDate(v.endAt)) return; // a field already failed; zod still runs the refinement
    const problem = rangeProblem(v.startAt, v.endAt);
    if (problem) ctx.addIssue({ code: "custom", path: ["endAt"], message: problem });
  });

const patchFields = {
  description: description.optional(),
  billable: z.boolean().optional(),
  startAt: entryInstant.optional(),
  projectId: projectId.optional(),
  /** What to add and remove, never the whole list (CLK-433): tags the sender was not shown stay. */
  tags: z.strictObject({ add: tagIds, remove: tagIds }).optional(),
};
const hasChange = (v: object) => Object.entries(v).some(([key, value]) => key !== "confirmed" && key !== "expected" && value !== undefined);
const NOTHING_TO_UPDATE = { message: "Nothing to update." };
/** The caller's yes to the overlap question (CLK-219, CLK-223); it changes nothing by itself. */
const confirmed = z.boolean().optional();

/** The times the sender was shown, for a change of times (CLK-422). It changes nothing by itself. */
const expected = z.strictObject({ startAt: instant, endAt: instant.nullable() }).optional();

/** Only the fields that change. The start/end pair is checked against the stored row in updateEntry. */
export const updateEntryPatch = z.strictObject({ ...patchFields, endAt: entryInstant.optional(), confirmed, expected }).refine(hasChange, NOTHING_TO_UPDATE);

/** The fields of a running timer its owner may change from the timer bar. No end time: stopping goes through stopTimer. */
export const runningTimerPatch = z.strictObject({ ...patchFields, confirmed, expected }).refine(hasChange, NOTHING_TO_UPDATE);

/**
 * The descriptions the sender may write over (CLK-483): the one its edit began from, and what it sent since. Compared as
 * a description is stored. Bounded as a description's raw text is: no longer one can be stored.
 */
export const writableOver = z.array(z.string().max(4 * MAX_DESCRIPTION_LENGTH).transform((text) => stripBidiControls(text).trim())).max(30).optional();

/** How long ago Stop was pressed. The bound is only sanity; what may end an entry is `startTimer`'s and `stopTimer`'s call. */
export const sincePress = z.int().min(0).max(31_536_000_000);

export const listEntriesInput = z
  .strictObject({
    from: instant,
    to: instant,
    userId: line(200).min(1).optional(),
  })
  .superRefine((v, ctx) => {
    if (!isDate(v.from) || !isDate(v.to)) return;
    if (v.to.getTime() <= v.from.getTime()) ctx.addIssue({ code: "custom", path: ["to"], message: "The range must end after it starts." });
    else if (v.to.getTime() - v.from.getTime() > MAX_LIST_RANGE_DAYS * 86_400_000) {
      ctx.addIssue({ code: "custom", path: ["to"], message: `The range can be at most ${MAX_LIST_RANGE_DAYS} days.` });
    }
  });

export type StartTimerInput = z.input<typeof startTimerInput>;
export type CreateEntryInput = z.input<typeof createEntryInput>;
export type UpdateEntryPatch = z.input<typeof updateEntryPatch>;
export type RunningTimerPatch = z.input<typeof runningTimerPatch>;
export type ListEntriesInput = z.input<typeof listEntriesInput>;
