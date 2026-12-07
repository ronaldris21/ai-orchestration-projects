import "server-only";
// Input validation for src/server/time-entries.ts (owner: CLK-4). Pure: no database, no request context, so the rules
// are unit-tested on their own. Every timestamp is cut to the whole second, which keeps duration_seconds exact.
import { z } from "zod";

export const MAX_DESCRIPTION_LENGTH = 3000;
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

const description = z
  .string()
  .trim()
  .max(MAX_DESCRIPTION_LENGTH, `Description can be at most ${MAX_DESCRIPTION_LENGTH} characters.`);

/**
 * An instant: an ISO 8601 string that carries its offset ("Z" or "+02:00"), or a Date (server actions pass Dates
 * through intact). A string without an offset is rejected, since its time zone would be a guess.
 */
export const instant = z
  .union([
    z.date({ error: "Enter a valid date and time." }),
    z.iso.datetime({ offset: true, error: "Use an ISO 8601 date and time with a UTC offset, e.g. 2026-12-05T09:00:00+01:00." }),
  ])
  .transform((v) => toWholeSecond(typeof v === "string" ? new Date(v) : v));

/** An instant that can be stored on an entry: from 2000 up to (not including) 2100. */
export const entryInstant = instant.refine((d) => d.getTime() >= EARLIEST_ENTRY_TIME.getTime() && d.getTime() < LATEST_ENTRY_TIME.getTime(), {
  message: "Times must be between the years 2000 and 2099.",
});

export const MAX_TAGS_PER_ENTRY = 50;
const projectId = z.uuid().nullable();
const tagIds = z
  .array(z.uuid())
  .max(MAX_TAGS_PER_ENTRY, `An entry can have at most ${MAX_TAGS_PER_ENTRY} tags.`)
  .transform((ids) => [...new Set(ids)]);

/**
 * The billable flag of a write. An explicit value wins. Otherwise a project that is newly set on the entry (null when
 * the project didn't change or was cleared) decides with its default, else the current value stays.
 */
export function resolveBillable(a: { explicit: boolean | undefined; current: boolean; newProject: { billableByDefault: boolean } | null }): boolean {
  return a.explicit ?? (a.newProject ? a.newProject.billableByDefault : a.current);
}

export const startTimerInput = z.strictObject({
  description: description.default(""),
  billable: z.boolean().optional(),
  projectId: projectId.default(null),
  tagIds: tagIds.default([]),
});

export const createEntryInput = z
  .strictObject({
    description: description.default(""),
    startAt: entryInstant,
    endAt: entryInstant,
    billable: z.boolean().optional(),
    projectId: projectId.default(null),
    tagIds: tagIds.default([]),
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
  tagIds: tagIds.optional(),
};
const hasChange = (v: object) => Object.values(v).some((x) => x !== undefined);
const NOTHING_TO_UPDATE = { message: "Nothing to update." };

/** Only the fields that change. The start/end pair is checked against the stored row in updateEntry. */
export const updateEntryPatch = z.strictObject({ ...patchFields, endAt: entryInstant.optional() }).refine(hasChange, NOTHING_TO_UPDATE);

/** The fields of a running timer its owner may change from the timer bar. No end time: stopping goes through stopTimer. */
export const runningTimerPatch = z.strictObject(patchFields).refine(hasChange, NOTHING_TO_UPDATE);

export const listEntriesInput = z
  .strictObject({
    from: instant,
    to: instant,
    userId: z.string().min(1).max(200).optional(),
  })
  .superRefine((v, ctx) => {
    if (!isDate(v.from) || !isDate(v.to)) return;
    if (v.to.getTime() <= v.from.getTime()) ctx.addIssue({ code: "custom", path: ["to"], message: "The range must end after it starts." });
    else if (v.to.getTime() - v.from.getTime() > MAX_LIST_RANGE_DAYS * 86_400_000) {
      ctx.addIssue({ code: "custom", path: ["to"], message: `The range can be at most ${MAX_LIST_RANGE_DAYS} days.` });
    }
  });

/**
 * What deleteEntry returned, handed back for undo. It comes from the client, so the server re-checks who may own it and
 * forces the caller's workspace. Same limits as create; a running snapshot also gets runningProblem() in restoreEntry,
 * which needs the database clock. Any entry this module stored passes these (stops are capped at 999 hours).
 */
export const restoreSnapshot = z
  .object({
    id: z.uuid(),
    userId: z.string().min(1).max(200),
    description,
    startedAt: entryInstant,
    endedAt: entryInstant.nullable(),
    billable: z.boolean(),
    projectId: projectId.default(null),
    tagIds: tagIds.default([]),
    createdAt: instant.optional(),
  })
  .superRefine((v, ctx) => {
    if (!isDate(v.startedAt) || !isDate(v.endedAt)) return;
    const problem = rangeProblem(v.startedAt, v.endedAt);
    if (problem) ctx.addIssue({ code: "custom", path: ["endedAt"], message: problem });
  });

export type StartTimerInput = z.input<typeof startTimerInput>;
export type CreateEntryInput = z.input<typeof createEntryInput>;
export type UpdateEntryPatch = z.input<typeof updateEntryPatch>;
export type RunningTimerPatch = z.input<typeof runningTimerPatch>;
export type ListEntriesInput = z.input<typeof listEntriesInput>;
export type RestoreSnapshot = z.input<typeof restoreSnapshot>;
