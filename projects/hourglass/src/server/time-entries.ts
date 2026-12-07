import "server-only";
// Time entries (owner: CLK-4). Every exported function reads the caller from getContext() (the session) and never
// takes a user or workspace id that decides access. Rules:
// - A member reads and writes only their own entries; an owner or admin, any entry in their workspace.
// - Nobody reaches another workspace's entries. An id the caller may not touch answers "not found", like a missing one.
// - Each user has at most one running timer across all their workspaces (partial unique index). Every write that can
//   create a running entry first takes a per-user transaction advisory lock, so concurrent starts queue up instead of
//   colliding, and starting a timer stops the previous one at the same instant in the same transaction.
// - Times are whole seconds from the database clock. A timer stopped in the second it started has no length; since
//   the schema requires ended_at > started_at, such an entry is discarded rather than stored.
// - No entry is longer than 999 hours, running or stopped. A timer left running past that is stopped at its 999-hour
//   mark, so a stop can never store more (the database checks it as well).
// - An entry may have a project and tags (CLK-13, src/server/entry-refs.ts). A write checks them inside its transaction:
//   they must belong to the caller's workspace and, when newly set, not be archived. Setting a project the entry
//   didn't have takes the project's billable default unless the caller sent `billable`.
import { and, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type { z } from "zod";
import { getDb } from "@/db/client";
import { timeEntries, workspaceMembers, type TimeEntry, type WorkspaceRole } from "@/db/schema";
import { getContext } from "./context";
import {
  checkProject,
  checkTags,
  currentTagIds,
  loadEntryViews,
  refViolation,
  replaceTags,
  type EntryView,
  type Executor,
  type RefProblem,
  type Tx,
} from "./entry-refs";
import { canManageTeam } from "./roles";
import {
  createEntryInput,
  listEntriesInput,
  MAX_ENTRY_SECONDS,
  rangeProblem,
  resolveBillable,
  restoreSnapshot,
  runningProblem,
  runningTimerPatch,
  secondsBetween,
  startTimerInput,
  updateEntryPatch,
  type CreateEntryInput,
  type ListEntriesInput,
  type RestoreSnapshot,
  type RunningTimerPatch,
  type StartTimerInput,
  type UpdateEntryPatch,
} from "./time-entry-input";
import { UUID, type Db } from "./workspaces";

export type { EntryView, TimeEntry };
export type EntryErrorCode = "not_found" | "invalid" | "conflict";
export type EntryResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: EntryErrorCode; error: string; fieldErrors?: Record<string, string[]> };
/** The previous running timer that startTimer stopped, or discarded when it had run for less than a second. */
export type StoppedTimer = { entry: TimeEntry; discarded: boolean };

type Caller = { user: { id: string }; workspace: { id: string }; role: WorkspaceRole };

const NOT_FOUND = "Time entry not found.";
const ok = <T>(value: T): EntryResult<T> => ({ ok: true, value });
const fail = (code: EntryErrorCode, error: string): EntryResult<never> => ({ ok: false, code, error });

function invalid(err: z.ZodError): EntryResult<never> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of err.issues) {
    const key = issue.path.length ? issue.path.join(".") : "_";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return { ok: false, code: "invalid", error: err.issues[0]?.message ?? "Invalid input.", fieldErrors };
}

type Refs = { projectId: string | null; tagIds: readonly string[] };
const NO_REFS: Refs = { projectId: null, tagIds: [] };
type RefCheck = { ok: true; project: { billableByDefault: boolean } | null } | { ok: false; result: EntryResult<never> };

function refInvalid({ field, message }: RefProblem): EntryResult<never> {
  return { ok: false, code: "invalid", error: message, fieldErrors: { [field]: [message] } };
}

/**
 * Checks the project and tags a write wants to set (`undefined` = not touched) against the caller's workspace.
 * `keep` is what the entry already has: an archived project or tag stays acceptable there. `project` is the project's
 * billable default, when a project is being set.
 */
async function checkRefs(tx: Tx, workspaceId: string, want: { projectId?: string | null; tagIds?: readonly string[] }, keep: Refs): Promise<RefCheck> {
  let project: { billableByDefault: boolean } | null = null;
  if (want.projectId) {
    const found = await checkProject(tx, workspaceId, want.projectId, keep.projectId);
    if (!found.ok) return { ok: false, result: refInvalid(found.problem) };
    project = found;
  }
  const problem = want.tagIds ? await checkTags(tx, workspaceId, want.tagIds, keep.tagIds) : null;
  return problem ? { ok: false, result: refInvalid(problem) } : { ok: true, project };
}

/**
 * Checks an update of an entry that is locked as `row`, and returns the columns to set. A project that equals the
 * entry's current one is not a change: it is neither checked for archiving nor does it touch `billable`.
 */
async function planRefs(
  tx: Tx,
  workspaceId: string,
  row: TimeEntry,
  patch: { projectId?: string | null; tagIds?: readonly string[]; billable?: boolean },
): Promise<{ ok: true; set: { billable: boolean; projectId?: string | null } } | { ok: false; result: EntryResult<never> }> {
  const changed = patch.projectId !== undefined && patch.projectId !== row.projectId;
  const keepTags = patch.tagIds === undefined ? [] : await currentTagIds(tx, workspaceId, row.id);
  const check = await checkRefs(tx, workspaceId, { projectId: changed ? patch.projectId : undefined, tagIds: patch.tagIds }, { projectId: row.projectId, tagIds: keepTags });
  if (!check.ok) return check;
  const billable = resolveBillable({ explicit: patch.billable, current: row.billable, newProject: check.project });
  return { ok: true, set: { billable, ...(changed ? { projectId: patch.projectId } : {}) } };
}

/** A transaction whose project or tag foreign-key failures come back as results (see refGuarded). */
function refTransaction<T>(db: Db, fn: (tx: Tx) => Promise<EntryResult<T>>): Promise<EntryResult<T>> {
  return refGuarded(() => db.transaction(fn));
}

/** Inserts a new entry and its tag links; the caller has checked the project and tags. */
async function insertEntry(tx: Tx, values: typeof timeEntries.$inferInsert, tagIds: readonly string[]): Promise<TimeEntry> {
  const [entry] = await tx.insert(timeEntries).values(values).returning();
  if (!entry) throw new Error("time entry insert returned nothing");
  if (tagIds.length) await replaceTags(tx, values.workspaceId, entry.id, tagIds);
  return entry;
}

/** A project or tag deleted after its check fails the foreign key; that is answered like any unknown id. */
async function refGuarded<T>(fn: () => Promise<EntryResult<T>>): Promise<EntryResult<T>> {
  try {
    return await fn();
  } catch (err) {
    const problem = refViolation(err);
    if (!problem) throw err;
    return refInvalid(problem);
  }
}

async function caller(): Promise<{ db: Db; me: Caller }> {
  const ctx = await getContext();
  return { db: getDb(), me: { user: { id: ctx.user.id }, workspace: { id: ctx.workspace.id }, role: ctx.role } };
}

/** Rows of the caller's workspace that the caller may act on: all of them for owners and admins, else their own. */
function accessible(me: Caller) {
  const inWorkspace = eq(timeEntries.workspaceId, me.workspace.id);
  return canManageTeam(me.role) ? inWorkspace : and(inWorkspace, eq(timeEntries.userId, me.user.id));
}

/** Serializes every running-timer write of one user (across workspaces) until the transaction ends. */
async function lockUserTimer(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hourglass.time_entries.running'), hashtext(${userId}))`);
}

/** The database clock, cut to the whole second. Read after taking the lock, so it never runs behind a queued start. */
async function dbNow(tx: Tx): Promise<Date> {
  const rows = await tx.execute<{ now: string | Date }>(sql`select date_trunc('second', clock_timestamp()) as now`);
  const v = rows[0]?.now;
  if (v === undefined) throw new Error("clock query returned nothing");
  return new Date(v);
}

/**
 * Stops `userId`'s running timer (in any workspace) at `at`, or at its 999-hour mark if that comes first. Discards it
 * when it started at or after `at`.
 */
async function stopRunning(tx: Tx, userId: string, at: Date, workspaceId?: string): Promise<StoppedTimer | null> {
  const running = and(eq(timeEntries.userId, userId), isNull(timeEntries.endedAt), workspaceId ? eq(timeEntries.workspaceId, workspaceId) : undefined);
  const [row] = await tx.select().from(timeEntries).where(running).for("update").limit(1);
  if (!row) return null;
  if (row.startedAt.getTime() >= at.getTime()) {
    await tx.delete(timeEntries).where(eq(timeEntries.id, row.id));
    return { entry: row, discarded: true };
  }
  const end = new Date(Math.min(at.getTime(), row.startedAt.getTime() + MAX_ENTRY_SECONDS * 1000));
  const [stopped] = await tx
    .update(timeEntries)
    .set({ endedAt: end, durationSeconds: secondsBetween(row.startedAt, end) })
    .where(eq(timeEntries.id, row.id))
    .returning();
  if (!stopped) throw new Error("running entry vanished while locked");
  return { entry: stopped, discarded: false };
}

function isRunningConflict(err: unknown): boolean {
  for (let e: unknown = err; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    const pg = e as { code?: string; constraint_name?: string };
    if (pg.code === "23505" && pg.constraint_name === "time_entries_one_running_per_user") return true;
  }
  return false;
}

/**
 * Runs `fn` in a transaction holding `userId`'s timer lock. The lock makes a collision on the one-running index
 * impossible among callers that use it; the retry is a backstop so a writer that forgot the lock still can't surface
 * a 500 here.
 */
async function withTimerLock<T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(async (tx) => {
        await lockUserTimer(tx, userId);
        return fn(tx);
      });
    } catch (err) {
      if (attempt >= 3 || !isRunningConflict(err)) throw err;
    }
  }
}

async function findForUpdate(tx: Executor, me: Caller, id: string): Promise<TimeEntry | null> {
  if (!UUID.test(id)) return null;
  const [row] = await tx
    .select()
    .from(timeEntries)
    .where(and(eq(timeEntries.id, id), accessible(me)))
    .for("update")
    .limit(1);
  return row ?? null;
}

// ---------------------------------------------------------------------------------------------------------------------

/** The caller's running timer in the current workspace, with its project and tags, or null. */
export async function getRunning(): Promise<EntryView | null> {
  const { db, me } = await caller();
  const [row] = await loadEntryViews(
    db,
    and(eq(timeEntries.workspaceId, me.workspace.id), eq(timeEntries.userId, me.user.id), isNull(timeEntries.endedAt)),
    [],
  );
  return row ?? null;
}

/** The caller's running timer in the current workspace, locked until the transaction ends. */
async function runningHere(tx: Tx, me: Caller): Promise<TimeEntry | null> {
  const [row] = await tx
    .select()
    .from(timeEntries)
    .where(and(eq(timeEntries.workspaceId, me.workspace.id), eq(timeEntries.userId, me.user.id), isNull(timeEntries.endedAt)))
    .for("update")
    .limit(1);
  return row ?? null;
}

/**
 * Starts a timer for the caller in the current workspace. A timer already running (in any of the caller's workspaces)
 * is stopped at the new timer's start instant, in the same transaction.
 *
 * `expectRunning` is the id of the timer the client shows as running in this workspace, or null when it shows none.
 * When it is given and the server disagrees (another tab started or stopped a timer), nothing is written and the
 * answer is a conflict, so a stale or repeated click can't stop a timer the user never saw.
 */
export async function startTimer(
  input: StartTimerInput = {},
  opts: { expectRunning?: string | null } = {},
): Promise<EntryResult<{ entry: TimeEntry; previous: StoppedTimer | null }>> {
  const parsed = startTimerInput.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { db, me } = await caller();
  const { projectId, tagIds, billable, ...rest } = parsed.data;
  return refGuarded(() =>
    withTimerLock(db, me.user.id, async (tx) => {
      if (opts.expectRunning !== undefined && ((await runningHere(tx, me))?.id ?? null) !== opts.expectRunning) {
        return fail("conflict", "A timer is already running.");
      }
      const refs = await checkRefs(tx, me.workspace.id, { projectId, tagIds }, NO_REFS);
      if (!refs.ok) return refs.result;
      const at = await dbNow(tx);
      const previous = await stopRunning(tx, me.user.id, at);
      const entry = await insertEntry(
        tx,
        { workspaceId: me.workspace.id, userId: me.user.id, createdBy: me.user.id, startedAt: at, projectId, billable: resolveBillable({ explicit: billable, current: false, newProject: refs.project }), ...rest },
        tagIds,
      );
      return ok({ entry, previous });
    }),
  );
}

/**
 * Stops the caller's running timer in the current workspace. Not found when none is running. With `id`, stops only
 * that entry: a different running timer is a conflict and stays running.
 */
export async function stopTimer(opts: { id?: string } = {}): Promise<EntryResult<StoppedTimer>> {
  const { db, me } = await caller();
  return withTimerLock(db, me.user.id, async (tx) => {
    if (opts.id !== undefined) {
      const running = await runningHere(tx, me);
      if (!running) return fail("not_found", "No timer is running.");
      if (running.id !== opts.id) return fail("conflict", "A different timer is running now.");
    }
    const stopped = await stopRunning(tx, me.user.id, await dbNow(tx), me.workspace.id);
    return stopped ? ok(stopped) : fail("not_found", "No timer is running.");
  });
}

/**
 * Changes the description, billable flag or start of the caller's own running timer in the current workspace. The
 * entry is checked to be running and the caller's under the timer lock, before anything is written: a stopped entry,
 * or anyone else's, is not found and stays untouched.
 */
export async function updateRunningTimer(id: string, patch: RunningTimerPatch): Promise<EntryResult<TimeEntry>> {
  const { db, me } = await caller();
  const parsed = runningTimerPatch.safeParse(patch);
  if (!parsed.success) return invalid(parsed.error);
  const { startAt, projectId, tagIds, billable, ...rest } = parsed.data;
  return refGuarded(() =>
    withTimerLock(db, me.user.id, async (tx) => {
      const running = await runningHere(tx, me);
      if (!running || typeof id !== "string" || running.id !== id) return fail("not_found", "This timer isn't running anymore.");
      if (startAt) {
        const problem = runningProblem(startAt, await dbNow(tx));
        if (problem) return { ok: false, code: "invalid", error: problem, fieldErrors: { startAt: [problem] } };
      }
      const plan = await planRefs(tx, me.workspace.id, running, { projectId, tagIds, billable });
      if (!plan.ok) return plan.result;
      const [updated] = await tx
        .update(timeEntries)
        .set({ ...rest, ...plan.set, ...(startAt ? { startedAt: startAt } : {}) })
        .where(eq(timeEntries.id, running.id))
        .returning();
      if (!updated) throw new Error("running entry vanished while locked");
      if (tagIds) await replaceTags(tx, me.workspace.id, running.id, tagIds);
      return ok(updated);
    }),
  );
}

/** Adds a finished entry for the caller (manual mode). */
export async function createEntry(input: CreateEntryInput): Promise<EntryResult<TimeEntry>> {
  const parsed = createEntryInput.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { db, me } = await caller();
  const { projectId, tagIds, billable, startAt, endAt, ...rest } = parsed.data;
  return refTransaction(db, async (tx) => {
    const refs = await checkRefs(tx, me.workspace.id, { projectId, tagIds }, NO_REFS);
    if (!refs.ok) return refs.result;
    const entry = await insertEntry(
      tx,
      {
        workspaceId: me.workspace.id,
        userId: me.user.id,
        createdBy: me.user.id,
        startedAt: startAt,
        endedAt: endAt,
        durationSeconds: secondsBetween(startAt, endAt),
        projectId,
        billable: resolveBillable({ explicit: billable, current: false, newProject: refs.project }),
        ...rest,
      },
      tagIds,
    );
    return ok(entry);
  });
}

/**
 * Changes description, billable, start, end, project or tags of an entry the caller may act on. Setting an end on a
 * running timer stops it. A running timer's start can't move into the future or more than 999 hours back. A project
 * or tags left out stay as they are; `projectId: null` and `tagIds: []` clear them.
 */
export async function updateEntry(id: string, patch: UpdateEntryPatch): Promise<EntryResult<TimeEntry>> {
  const parsed = updateEntryPatch.safeParse(patch);
  if (!parsed.success) return invalid(parsed.error);
  const { db, me } = await caller();
  const { startAt, endAt, projectId, tagIds, billable, ...rest } = parsed.data;
  return refTransaction(db, async (tx) => {
    const row = await findForUpdate(tx, me, id);
    if (!row) return fail("not_found", NOT_FOUND);
    const timing = await planTimes(tx, row, startAt, endAt);
    if (!timing.ok) return timing.result;
    const plan = await planRefs(tx, me.workspace.id, row, { projectId, tagIds, billable });
    if (!plan.ok) return plan.result;
    const [updated] = await tx
      .update(timeEntries)
      .set({ ...rest, ...timing.times, ...plan.set })
      .where(and(eq(timeEntries.id, row.id), eq(timeEntries.workspaceId, me.workspace.id)))
      .returning();
    if (!updated) return fail("not_found", NOT_FOUND);
    if (tagIds) await replaceTags(tx, me.workspace.id, row.id, tagIds);
    return ok(updated);
  });
}

type TimePlan = { ok: true; times: Partial<Pick<TimeEntry, "startedAt" | "endedAt" | "durationSeconds">> } | { ok: false; result: EntryResult<never> };

/** The time columns an update changes (none when it sends no start or end), or why the new range is not valid. */
async function planTimes(tx: Tx, row: TimeEntry, startAt: Date | undefined, endAt: Date | undefined): Promise<TimePlan> {
  if (!startAt && !endAt) return { ok: true, times: {} };
  const start = startAt ?? row.startedAt;
  const end = endAt ?? row.endedAt;
  const problem = end ? rangeProblem(start, end) : runningProblem(start, await dbNow(tx));
  if (problem) return { ok: false, result: { ok: false, code: "invalid", error: problem, fieldErrors: { [endAt ? "endAt" : "startAt"]: [problem] } } };
  return { ok: true, times: end ? { startedAt: start, endedAt: end, durationSeconds: secondsBetween(start, end) } : { startedAt: start } };
}

/** Deletes an entry the caller may act on and returns it with its tag ids, so the UI can offer undo through restoreEntry. */
export async function deleteEntry(id: string): Promise<EntryResult<TimeEntry & { tagIds: string[] }>> {
  if (!UUID.test(id)) return fail("not_found", NOT_FOUND);
  const { db, me } = await caller();
  return db.transaction(async (tx) => {
    const row = await findForUpdate(tx, me, id);
    if (!row) return fail("not_found", NOT_FOUND);
    const tagIds = await currentTagIds(tx, me.workspace.id, row.id);
    await tx.delete(timeEntries).where(eq(timeEntries.id, row.id));
    return ok({ ...row, tagIds });
  });
}

/**
 * Undo for deleteEntry: puts the snapshot back with its id. The snapshot comes from the client, so the entry always
 * lands in the caller's workspace and only for a user the caller may act on. Restoring twice is a no-op that returns
 * the entry. A running snapshot can't come back while its owner has another timer running, nor with a start more
 * than 999 hours ago (the same rule as updateEntry). The project and tags are re-checked against the caller's
 * workspace, but an archived one is fine: undo reproduces a state the entry already had.
 */
export async function restoreEntry(snapshot: RestoreSnapshot): Promise<EntryResult<TimeEntry>> {
  const parsed = restoreSnapshot.safeParse(snapshot);
  if (!parsed.success) return invalid(parsed.error);
  const s = parsed.data;
  const { db, me } = await caller();
  if (s.userId !== me.user.id) {
    if (!canManageTeam(me.role)) return fail("not_found", NOT_FOUND);
    const [member] = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, me.workspace.id), eq(workspaceMembers.userId, s.userId)))
      .limit(1);
    if (!member) return fail("not_found", NOT_FOUND);
  }
  return refGuarded(() => restoreLocked(db, me, s));
}

async function restoreLocked(db: Db, me: Caller, s: z.output<typeof restoreSnapshot>): Promise<EntryResult<TimeEntry>> {
  return withTimerLock(db, s.userId, async (tx) => {
    const existing = await findForUpdate(tx, me, s.id);
    if (existing) return ok(existing);
    if (!s.endedAt) {
      const problem = runningProblem(s.startedAt, await dbNow(tx));
      if (problem) return { ok: false, code: "invalid", error: problem, fieldErrors: { startedAt: [problem] } };
      const [running] = await tx
        .select({ id: timeEntries.id })
        .from(timeEntries)
        .where(and(eq(timeEntries.userId, s.userId), isNull(timeEntries.endedAt)))
        .limit(1);
      if (running) return fail("conflict", "Another timer is running. Stop it before restoring this one.");
    }
    const refs = await checkRefs(tx, me.workspace.id, s, s);
    if (!refs.ok) return refs.result;
    const [restored] = await tx
      .insert(timeEntries)
      .values({
        id: s.id,
        workspaceId: me.workspace.id,
        userId: s.userId,
        description: s.description,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        durationSeconds: s.endedAt ? secondsBetween(s.startedAt, s.endedAt) : null,
        billable: s.billable,
        projectId: s.projectId,
        createdBy: me.user.id,
        ...(s.createdAt ? { createdAt: s.createdAt } : {}),
      })
      .onConflictDoNothing({ target: timeEntries.id })
      .returning();
    // The id belongs to an entry the caller can't see (another workspace or user): same answer as a missing one.
    if (!restored) return fail("not_found", NOT_FOUND);
    if (s.tagIds.length) await replaceTags(tx, me.workspace.id, restored.id, s.tagIds);
    return ok(restored);
  });
}

/**
 * Entries (with their project and tags) that start in [from, to), newest first. Defaults to the caller's own; owners and admins may pass the
 * `userId` of anyone in their workspace. A member asking for someone else gets an empty list.
 */
export async function listEntries(input: ListEntriesInput): Promise<EntryResult<EntryView[]>> {
  const parsed = listEntriesInput.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { db, me } = await caller();
  const target = parsed.data.userId ?? me.user.id;
  if (target !== me.user.id && !canManageTeam(me.role)) return ok([]);
  const rows = await loadEntryViews(
    db,
    and(
      eq(timeEntries.workspaceId, me.workspace.id),
      eq(timeEntries.userId, target),
      gte(timeEntries.startedAt, parsed.data.from),
      lt(timeEntries.startedAt, parsed.data.to),
    ),
    [desc(timeEntries.startedAt), desc(timeEntries.id)],
  );
  return ok(rows);
}
