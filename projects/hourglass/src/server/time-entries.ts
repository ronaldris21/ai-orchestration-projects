import "server-only";
// Time entries (owner: CLK-4). Every exported function reads the caller from getContext() (the session) and never
// takes a user or workspace id that decides access. The exceptions, lockUserTimer and stopRunning, are for
// src/config/privacy.ts, which passes the session's own user. Rules:
// - A member reads and writes only their own entries; an owner or admin, any entry in their workspace. An owner or admin
//   adds time for a member only through entryTransaction (CLK-29): the entry is the member's, createdBy the caller.
// - Nobody reaches another workspace's entries. An id the caller may not touch answers "not found", like a missing one.
// - Each user has at most one running timer across all their workspaces (partial unique index). Every write that can
//   create a running entry first takes a per-user transaction advisory lock, so concurrent starts queue up instead of
//   colliding, and starting a timer stops the previous one at the same instant in the same transaction.
// - Times are whole seconds from the database clock. A timer stopped in the second it started has no length; since
//   the schema requires ended_at > started_at, such an entry is discarded rather than stored.
// - No entry is longer than 999 hours, running or stopped. A timer left running past that is stopped at its 999-hour
//   mark, so a stop can never store more (the database checks it as well).
// - An entry may have a project and tags (CLK-13, src/server/entry-refs.ts). A write checks them inside its transaction:
//   they must belong to the caller's workspace and, when newly set, not be archived.
// - Billable (CLK-159): a project picked on a new entry, or on one that had none, turns `billable` on when the project
//   is billable by default. No project change turns it off, and a `billable` the caller sends always wins.
// - Undo (CLK-128): deleteEntry keeps the deleted row in time_entry_tombstones and returns that row's id as the undo
//   token. restoreEntry takes only the token and re-inserts what the server kept, never anything the client sends.
//   Expired tombstones are purged by src/server/tombstone-purge.ts, never in a user's transaction.
// - A new entry may name its own id (CLK-423). A send whose id is already stored for this owner and workspace, with the
//   same times, is a repeat: success with that entry, nothing written or asked. Any other use of a taken id is refused.
// - A change of times may name the times its sender was shown (`expected`, CLK-422; the actions require them). When the
//   locked row has others, and not already what is asked for, nothing is written: "conflict" with the current times.
// - An edit of tags names what to add and remove (CLK-433), applied to the tags the locked row has; the rest stay.
// - Every write of an entry's start or end (CLK-184, CLK-219, CLK-223: createEntry, updateEntry, updateRunningTimer, and
//   Duplicate through createEntry) asks first (code "confirm", nothing saved) when the new range overlaps the entry owner's own entries in the workspace
//   (createEntry also when it starts after now). The same input with `confirmed: true` saves it; overlaps are allowed once confirmed.
// - A write made of reads and entry writes runs in entryTransaction, whose writes are these same ones.
import { and, eq, gt, gte, isNull, lt, sql } from "drizzle-orm";
import type { z } from "zod";
import { getDb } from "@/db/client";
import type { TagChange } from "@/components/tracker/picker-types";
import type { Concerns, Overlap } from "@/lib/time";
import { stripBidiControls } from "@/lib/text";
import { timeEntries, timeEntryTombstones, workspaceMembers, type TimeEntry, type TimeEntryTombstone, type WorkspaceRole } from "@/db/schema";
import { getContext } from "./context";
import {
  checkProject,
  checkTags,
  currentTagIds,
  loadEntryViews,
  NEWEST_FIRST,
  refViolation,
  replaceTags,
  type EntryView,
  type Executor,
  type RefProblem,
  type Tx,
} from "./entry-refs";
import { findConcerns } from "./entry-overlap";
import { canManageTeam, MEMBER_CHANGE_MESSAGES } from "./roles";
import {
  createEntryInput,
  listEntriesInput,
  MAX_ENTRY_SECONDS,
  MAX_TAGS_PER_ENTRY,
  rangeProblem,
  resolveBillable,
  runningProblem,
  runningTimerPatch,
  writableOver,
  secondsBetween,
  startTimerInput,
  TOO_MANY_TAGS,
  toWholeSecond,
  updateEntryPatch,
  type CreateEntryInput,
  type ListEntriesInput,
  type RunningTimerPatch,
  type StartTimerInput,
  type UpdateEntryPatch,
} from "./time-entry-input";
import { STOP_MAX_AGE_MS, STOP_MAX_AHEAD_MS, STOP_MAX_TRANSIT_MS } from "@/lib/stop-intent";
import { holdAccount, requireAccount, UUID, type Db } from "./workspaces";

export type { EntryView, TimeEntry };
export type EntryErrorCode = "not_found" | "invalid" | "conflict";
/** An entry's two times; a running timer has no end. */
export type ShownTimes = { startAt: Date; endAt: Date | null };
export type EntryResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: EntryErrorCode; error: string; fieldErrors?: Record<string, string[]>; current?: ShownTimes; description?: string };
/** A timer whose stop the caller hasn't heard back about, and how long ago Stop was pressed. */
export type Stopping = { id: string; agoMs: number };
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

/** The tags an entry that has `current` ends up with, or null when an add would take it over the limit. */
function changedTags(current: readonly string[], { add, remove }: TagChange): string[] | null {
  const gone = new Set(remove);
  const next = [...new Set([...current.filter((id) => !gone.has(id)), ...add])];
  return add.length && next.length > MAX_TAGS_PER_ENTRY ? null : next;
}

/**
 * Checks an update of an entry that is locked as `row`, and returns the columns to set and, for a change of tags, the
 * tags the entry then has. A project that equals the entry's current one is not a change, so it isn't checked for
 * archiving. A billable default reaches only an entry that had no project.
 */
async function planRefs(
  tx: Tx,
  workspaceId: string,
  row: TimeEntry,
  patch: { projectId?: string | null; tags?: TagChange; billable?: boolean },
): Promise<{ ok: true; set: { billable: boolean; projectId?: string | null }; tagIds?: string[] } | { ok: false; result: EntryResult<never> }> {
  const changed = patch.projectId !== undefined && patch.projectId !== row.projectId;
  const current = patch.tags ? await currentTagIds(tx, workspaceId, row.id) : [];
  const check = await checkRefs(tx, workspaceId, { projectId: changed ? patch.projectId : undefined, tagIds: patch.tags?.add }, { projectId: row.projectId, tagIds: current });
  if (!check.ok) return check;
  const tagIds = patch.tags && changedTags(current, patch.tags);
  if (tagIds === null) return { ok: false, result: refInvalid({ field: "tagIds", message: TOO_MANY_TAGS }) };
  const newProject = row.projectId === null ? check.project : null;
  const billable = resolveBillable({ explicit: patch.billable, current: row.billable, newProject });
  return { ok: true, set: { billable, ...(changed ? { projectId: patch.projectId } : {}) }, tagIds };
}

/** A transaction whose project or tag foreign-key failures come back as results (see refGuarded). */
function refTransaction<R>(db: Db, fn: (tx: Tx) => Promise<R>): Promise<R | EntryResult<never>> {
  return refGuarded(() => db.transaction(fn));
}

/** Inserts a new entry and its tag links; the caller has checked the project and tags. Null when `values.id` is taken. */
async function insertEntry(tx: Tx, values: typeof timeEntries.$inferInsert, tagIds: readonly string[]): Promise<TimeEntry | null> {
  const [entry] = await tx.insert(timeEntries).values(values).onConflictDoNothing({ target: timeEntries.id }).returning();
  if (!entry) return null;
  if (tagIds.length) await replaceTags(tx, values.workspaceId, entry.id, tagIds);
  return entry;
}

/** A project or tag deleted after its check fails the foreign key; that is answered like any unknown id. */
async function refGuarded<R>(fn: () => Promise<R>): Promise<R | EntryResult<never>> {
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
export async function lockUserTimer(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hourglass.time_entries.running'), hashtext(${userId}))`);
}

/** The database clock `agoMs` ago, cut to the whole second. Read after taking the lock, so it never runs behind a queued start. */
async function dbNow(tx: Executor, agoMs = 0): Promise<Date> {
  const rows = await tx.execute<{ now: string | Date }>(sql`select date_trunc('second', clock_timestamp() - ${agoMs}::int * interval '1 millisecond') as now`);
  const v = rows[0]?.now;
  if (v === undefined) throw new Error("clock query returned nothing");
  return new Date(v);
}

/**
 * Stops `userId`'s running timer (in any workspace) at `at`, or at its 999-hour mark if that comes first. Discards it
 * when it started at or after `at`.
 */
export async function stopRunning(tx: Tx, userId: string, at: Date, workspaceId?: string): Promise<StoppedTimer | null> {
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

/**
 * When Stop was pressed, `agoMs` ago, as the database's clock has it. Null when `running` can't end then: the press is
 * in the future, older than a stop may be sent, or before the entry started.
 */
async function pressedAt(tx: Executor, running: TimeEntry, agoMs: number): Promise<Date | null> {
  if (!(agoMs >= 0 && agoMs <= STOP_MAX_AGE_MS)) return null;
  const at = await dbNow(tx, Math.round(agoMs));
  return at >= running.startedAt ? at : null;
}

/**
 * Null when what runs is neither what the caller shows (`expectRunning`) nor the timer it is `stopping`. Otherwise
 * `endsAt` is when the running timer ends, if not at the new one's start.
 */
async function asExpected(tx: Tx, me: Caller, { expectRunning, stopping }: { expectRunning?: string | null; stopping?: Stopping | null }): Promise<{ endsAt: Date | null } | null> {
  if (expectRunning === undefined) return { endsAt: null };
  const current = await runningHere(tx, me);
  if (current && current.id === stopping?.id) return { endsAt: await pressedAt(tx, current, stopping.agoMs) };
  return (current?.id ?? null) === expectRunning ? { endsAt: null } : null;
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
        await requireAccount(tx, userId);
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
 *
 * `stopping` names a timer the client told to stop without hearing back. Whether that stop landed or not, this start
 * goes ahead: finding it still running is not a mismatch. It then ends when Stop was pressed (see `pressedAt`), or like
 * any running timer at the new start when that time can't be accepted.
 */
export async function startTimer(
  input: StartTimerInput = {},
  opts: { expectRunning?: string | null; stopping?: Stopping | null } = {},
): Promise<EntryResult<{ entry: TimeEntry; previous: StoppedTimer | null }>> {
  const parsed = startTimerInput.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { db, me } = await caller();
  const { projectId, tagIds, billable, ...rest } = parsed.data;
  return refGuarded(() =>
    withTimerLock(db, me.user.id, async (tx) => {
      const expected = await asExpected(tx, me, opts);
      if (!expected) return fail("conflict", "A timer is already running.");
      const refs = await checkRefs(tx, me.workspace.id, { projectId, tagIds }, NO_REFS);
      if (!refs.ok) return refs.result;
      const at = await dbNow(tx);
      const previous = await stopRunning(tx, me.user.id, expected.endsAt ?? at);
      const entry = await insertEntry(
        tx,
        { workspaceId: me.workspace.id, userId: me.user.id, createdBy: me.user.id, startedAt: at, projectId, billable: resolveBillable({ explicit: billable, current: false, newProject: refs.project }), ...rest },
        tagIds,
      );
      if (!entry) throw new Error("time entry insert returned nothing");
      return ok({ entry, previous });
    }),
  );
}

/** A Stop that was too long on its way, or doesn't say when it was sent. Nothing changed. */
export type TooLate = { ok: false; code: "late"; error: string };

/** `sentAt` is when the request was sent, on this server's clock in ms, and null when the browser didn't know it. */
type StopOptions = { id?: string; agoMs?: number; sentAt?: number | null; description?: string };

const arrivedInTime = (sentAt: number | null) => {
  const onItsWay = sentAt === null ? NaN : Date.now() - sentAt;
  return onItsWay >= -STOP_MAX_AHEAD_MS && onItsWay <= STOP_MAX_TRANSIT_MS;
};

/** Whether the timer that runs may be stopped as `opts` ask, and when it then ends (null: now). Holds the timer lock. */
async function checkStop(tx: Tx, me: Caller, { id, agoMs, sentAt }: StopOptions): Promise<EntryResult<Date | null> | TooLate> {
  const running = await runningHere(tx, me);
  if (!running) return fail("not_found", "No timer is running.");
  if (id === undefined) return ok(null);
  if (running.id !== id) return fail("conflict", "A different timer is running now.");
  if (sentAt !== undefined && !arrivedInTime(sentAt)) return { ok: false, code: "late", error: "That Stop arrived too late. The timer is still running." };
  if (agoMs === undefined || running.startedAt > (await dbNow(tx))) return ok(null); // no press fits a start still to come
  const pressed = await pressedAt(tx, running, agoMs);
  return pressed ? ok(pressed) : fail("conflict", "That Stop can't be applied anymore. The timer is still running.");
}

/**
 * Stops the caller's running timer in the current workspace. Not found when none is running. With `id`, stops only
 * that entry: a different running timer is a conflict and stays running. With `agoMs` too, the entry ends that long
 * before now, when Stop was pressed; a time that can't be accepted is a conflict and the timer stays running.
 * With `sentAt`, a request over STOP_MAX_TRANSIT_MS on its way is `late` and the timer stays running: whoever sent it
 * has been told that it failed. This is judged under the timer lock, so waiting for the lock counts as well.
 * `description` is saved in the same transaction, or refused together with the stop.
 */
export async function stopTimer(opts: StopOptions = {}): Promise<EntryResult<StoppedTimer> | TooLate> {
  const { db, me } = await caller();
  return withTimerLock(db, me.user.id, async (tx) => {
    const allowed = await checkStop(tx, me, opts);
    if (!allowed.ok) return allowed;
    if (opts.description !== undefined) {
      const patch = runningTimerPatch.safeParse({ description: opts.description });
      if (!patch.success) return invalid(patch.error);
      const running = and(eq(timeEntries.workspaceId, me.workspace.id), eq(timeEntries.userId, me.user.id), isNull(timeEntries.endedAt));
      await tx.update(timeEntries).set({ description: patch.data.description }).where(running);
    }
    const stopped = await stopRunning(tx, me.user.id, allowed.value ?? (await dbNow(tx)), me.workspace.id);
    return stopped ? ok(stopped) : fail("not_found", "No timer is running.");
  });
}

/**
 * Changes the description, billable flag, project, tags or start of the caller's own running timer in the current
 * workspace. The entry is checked to be running and the caller's under the timer lock, before anything is written: a
 * stopped entry, or anyone else's, is not found and stays untouched. A start that moves over the caller's other entries
 * (up to now) is not saved until the patch carries `confirmed: true` (`NeedsConfirmation`); other edits never ask.
 * With `over`, a description is written only over one of those (CLK-483): with another one stored, nothing is saved and
 * the conflict says which it is. Checked and written under the same lock.
 */
export async function updateRunningTimer(id: string, patch: RunningTimerPatch & { confirmed: true }, over?: string[]): Promise<EntryResult<TimeEntry>>;
export async function updateRunningTimer(id: string, patch: Omit<RunningTimerPatch, "startAt" | "confirmed"> & { startAt?: undefined }, over?: string[]): Promise<EntryResult<TimeEntry>>;
export async function updateRunningTimer(id: string, patch: RunningTimerPatch, over?: string[]): Promise<EntryResult<TimeEntry> | NeedsConfirmation>;
export async function updateRunningTimer(id: string, patch: RunningTimerPatch, over?: string[]): Promise<EntryResult<TimeEntry> | NeedsConfirmation> {
  const { db, me } = await caller();
  const parsed = runningTimerPatch.safeParse(patch);
  if (!parsed.success) return invalid(parsed.error);
  const { startAt, projectId, tags, billable, confirmed, expected, ...rest } = parsed.data;
  return refGuarded(() =>
    withTimerLock(db, me.user.id, async (tx) => {
      const running = await runningHere(tx, me);
      if (!running || typeof id !== "string" || running.id !== id) return fail("not_found", "This timer isn't running anymore.");
      const refused = await refuseRunningEdit(tx, running, { description: rest.description, over, startAt, expected, confirmed });
      if (refused) return refused;
      const plan = await planRefs(tx, me.workspace.id, running, { projectId, tags, billable });
      if (!plan.ok) return plan.result;
      const [updated] = await tx
        .update(timeEntries)
        .set({ ...rest, ...plan.set, ...(startAt ? { startedAt: startAt } : {}) })
        .where(eq(timeEntries.id, running.id))
        .returning();
      if (!updated) throw new Error("running entry vanished while locked");
      if (plan.tagIds) await replaceTags(tx, me.workspace.id, running.id, plan.tagIds);
      return ok(updated);
    }),
  );
}

/** The refusal of a description the sender may not write over the stored one, or null (see updateRunningTimer). */
function describedElsewhere(row: TimeEntry, sent: string | undefined, unchecked: string[] | undefined): EntryResult<never> | null {
  const named = writableOver.safeParse(unchecked);
  if (!named.success) return invalid(named.error);
  const over = named.data;
  if (sent === undefined || !over) return null;
  const has = stripBidiControls(row.description).trim(); // an old row may never have been normalised
  if (has === sent || over.includes(has)) return null;
  return { ok: false, code: "conflict", error: "The description changed somewhere else, so it wasn't saved.", description: row.description };
}

type RunningEdit = { description?: string; over?: string[]; startAt?: Date; expected?: ShownTimes; confirmed?: boolean };

/** Why these changes can't be made to the running timer as it is stored now, or null. */
async function refuseRunningEdit(tx: Tx, running: TimeEntry, { description, over, startAt, expected, confirmed }: RunningEdit) {
  const changed = describedElsewhere(running, description, over);
  if (changed || !startAt) return changed;
  return refuseStartMove(tx, running, { startAt, expected, confirmed });
}

/**
 * Why a running timer's start can't move to `startAt` yet: the sender was shown another start, the time is not valid, or it
 * overlaps the owner's entries and isn't confirmed. Null when it can.
 */
async function refuseStartMove(
  tx: Tx,
  running: TimeEntry,
  { startAt, expected, confirmed }: { startAt: Date; expected: ShownTimes | undefined; confirmed: boolean | undefined },
): Promise<EntryResult<never> | NeedsConfirmation | null> {
  const changed = changedSince(running, expected, { startAt });
  if (changed) return changed;
  const problem = runningProblem(startAt, await dbNow(tx));
  if (problem) return { ok: false, code: "invalid", error: problem, fieldErrors: { startAt: [problem] } };
  const overlap = confirmed ? null : await overlapAfterMove(tx, running, { startedAt: startAt });
  return overlap ? needsConfirmation({ future: false, overlap }) : null;
}

/** A manual add that needs a yes first (CLK-184): nothing was saved. Resend the same input with `confirmed: true`. */
export type NeedsConfirmation = { ok: false; code: "confirm"; error: string; concerns: Concerns };
const needsConfirmation = (concerns: Concerns): NeedsConfirmation => ({ ok: false, code: "confirm", error: "Confirm this entry first.", concerns });

/**
 * Adds a finished entry for the caller (manual mode). An entry that overlaps the caller's own entries or starts after
 * now is not saved until the input carries `confirmed: true`; the answer says which (`NeedsConfirmation`).
 */
export async function createEntry(input: CreateEntryInput & { confirmed: true }): Promise<EntryResult<TimeEntry>>;
export async function createEntry(input: CreateEntryInput): Promise<EntryResult<TimeEntry> | NeedsConfirmation>;
export async function createEntry(input: CreateEntryInput): Promise<EntryResult<TimeEntry> | NeedsConfirmation> {
  const parsed = createEntryInput.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { db, me } = await caller();
  return refTransaction(db, (tx) => createIn(tx, me, parsed.data));
}

const ID_TAKEN = "This entry wasn't added. Press again to add it.";

/**
 * The answer to an add whose `id` `ownerId` already has in this workspace, or null when there is no such entry. No other
 * row is ever read, so an id that is someone else's is only found out by the insert.
 */
async function addedBefore(tx: Tx, me: Caller, ownerId: string, { id, startAt, endAt }: { id?: string; startAt: Date; endAt: Date }): Promise<EntryResult<TimeEntry> | null> {
  if (!id) return null;
  const [row] = await tx
    .select()
    .from(timeEntries)
    .where(and(eq(timeEntries.id, id), eq(timeEntries.workspaceId, me.workspace.id), eq(timeEntries.userId, ownerId)))
    .limit(1);
  if (!row) return null;
  return row.startedAt.getTime() === startAt.getTime() && row.endedAt?.getTime() === endAt.getTime() ? ok(row) : fail("conflict", ID_TAKEN);
}

/** createEntry inside the caller's transaction, for `ownerId`, whom the caller has already been allowed to act for. */
async function createIn(tx: Tx, me: Caller, data: z.output<typeof createEntryInput>, ownerId = me.user.id): Promise<EntryResult<TimeEntry> | NeedsConfirmation> {
  const { projectId, tagIds, billable, startAt, endAt, confirmed, ...rest } = data;
  if (!(await holdAccount(tx, ownerId))) return fail("not_found", MEMBER_CHANGE_MESSAGES.not_found);
  const before = await addedBefore(tx, me, ownerId, data);
  if (before) return before;
  const refs = await checkRefs(tx, me.workspace.id, { projectId, tagIds }, NO_REFS);
  if (!refs.ok) return refs.result;
  if (!confirmed) {
    const concerns = await findConcerns(tx, { userId: ownerId, workspaceId: me.workspace.id, excludeId: data.id }, { startedAt: startAt, endedAt: endAt }, await dbNow(tx));
    if (concerns.future || concerns.overlap) return needsConfirmation(concerns);
  }
  const entry = await insertEntry(
    tx,
    {
      workspaceId: me.workspace.id,
      userId: ownerId,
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
  // Not inserted: the id was taken while this send ran, by the first send of the same add or by someone else's entry.
  return entry ? ok(entry) : ((await addedBefore(tx, me, ownerId, data)) ?? fail("conflict", ID_TAKEN));
}

/**
 * Changes description, billable, start, end, project or tags of an entry the caller may act on. Setting an end on a
 * running timer stops it. A running timer's start can't move into the future or more than 999 hours back. A project
 * or tags left out stay as they are; `projectId: null` clears the project, and `tags` names only what to add and remove.
 * A start or end change that makes the entry overlap another of its owner's is not saved until the patch carries
 * `confirmed: true` (`NeedsConfirmation`).
 */
export async function updateEntry(id: string, patch: UpdateEntryPatch & { confirmed: true }): Promise<EntryResult<TimeEntry>>;
export async function updateEntry(id: string, patch: UpdateEntryPatch): Promise<EntryResult<TimeEntry> | NeedsConfirmation>;
export async function updateEntry(id: string, patch: UpdateEntryPatch): Promise<EntryResult<TimeEntry> | NeedsConfirmation> {
  const parsed = updateEntryPatch.safeParse(patch);
  if (!parsed.success) return invalid(parsed.error);
  const { db, me } = await caller();
  return refTransaction(db, (tx) => updateIn(tx, me, id, parsed.data));
}

/** updateEntry inside the caller's transaction. */
async function updateIn(tx: Tx, me: Caller, id: string, data: z.output<typeof updateEntryPatch>): Promise<EntryResult<TimeEntry> | NeedsConfirmation> {
  const { startAt, endAt, projectId, tags, billable, confirmed, expected, ...rest } = data;
  const row = await findForUpdate(tx, me, id);
  if (!row) return fail("not_found", NOT_FOUND);
  const changed = changedSince(row, expected, { startAt, endAt });
  if (changed) return changed;
  const timing = await planTimes(tx, row, startAt, endAt);
  if (!timing.ok) return timing.result;
  if (!confirmed) {
    const overlap = await overlapAfterMove(tx, row, timing.times);
    if (overlap) return needsConfirmation({ future: false, overlap });
  }
  const plan = await planRefs(tx, me.workspace.id, row, { projectId, tags, billable });
  if (!plan.ok) return plan.result;
  const [updated] = await tx
    .update(timeEntries)
    .set({ ...rest, ...timing.times, ...plan.set })
    .where(and(eq(timeEntries.id, row.id), eq(timeEntries.workspaceId, me.workspace.id)))
    .returning();
  if (!updated) return fail("not_found", NOT_FOUND);
  if (plan.tagIds) await replaceTags(tx, me.workspace.id, row.id, plan.tagIds);
  return ok(updated);
}

/**
 * The owner's other entries a changed range of `row` would overlap, or null when the range is not changed. A running entry
 * counts as ending at the database's now, as findConcerns counts other running entries.
 */
async function overlapAfterMove(tx: Tx, row: TimeEntry, times: TimePlanTimes): Promise<Overlap | null> {
  const startedAt = times.startedAt ?? row.startedAt;
  const endedAt = times.endedAt ?? row.endedAt;
  const moved = startedAt.getTime() !== row.startedAt.getTime() || endedAt?.getTime() !== row.endedAt?.getTime();
  if (!moved) return null;
  const now = await dbNow(tx);
  const { overlap } = await findConcerns(tx, { userId: row.userId, workspaceId: row.workspaceId, excludeId: row.id }, { startedAt, endedAt: endedAt ?? now }, now);
  return overlap;
}

const CHANGED_ELSEWHERE = "This entry's times changed somewhere else, so nothing was saved. Check them and save again.";

/** Whether `row` has these times, to the whole second, as every sent time is. */
function hasTimes(row: TimeEntry, { startAt, endAt }: ShownTimes): boolean {
  const second = (d: Date | null) => d && toWholeSecond(d).getTime();
  return second(row.startedAt) === second(startAt) && second(row.endedAt) === second(endAt);
}

/**
 * The refusal of a change of times whose sender was shown other times than the locked `row` has, or null. A row that
 * already has what is asked for is a repeat of a stored save, not a change.
 */
function changedSince(row: TimeEntry, expected: ShownTimes | undefined, sent: { startAt?: Date; endAt?: Date }): EntryResult<never> | null {
  if (!expected || (!sent.startAt && !sent.endAt) || hasTimes(row, expected)) return null;
  if (hasTimes(row, { startAt: sent.startAt ?? expected.startAt, endAt: sent.endAt ?? expected.endAt })) return null;
  return { ok: false, code: "conflict", error: CHANGED_ELSEWHERE, current: { startAt: row.startedAt, endAt: row.endedAt } };
}

type TimePlanTimes = Partial<Pick<TimeEntry, "startedAt" | "endedAt" | "durationSeconds">>;
type TimePlan = { ok: true; times: TimePlanTimes } | { ok: false; result: EntryResult<never> };

/** The time columns an update changes (none when it sends no start or end), or why the new range is not valid. */
async function planTimes(tx: Tx, row: TimeEntry, startAt: Date | undefined, endAt: Date | undefined): Promise<TimePlan> {
  if (!startAt && !endAt) return { ok: true, times: {} };
  const start = startAt ?? row.startedAt;
  const end = endAt ?? row.endedAt;
  const problem = end ? rangeProblem(start, end) : runningProblem(start, await dbNow(tx));
  if (problem) return { ok: false, result: { ok: false, code: "invalid", error: problem, fieldErrors: { [endAt ? "endAt" : "startAt"]: [problem] } } };
  return { ok: true, times: end ? { startedAt: start, endedAt: end, durationSeconds: secondsBetween(start, end) } : { startedAt: start } };
}

export const UNDO_WINDOW_SECONDS = 60;
export type DeletedEntry = { id: string; undoToken: string; undoExpiresAt: Date };
const UNDO_GONE = "This delete can no longer be undone.";

async function writeTombstone(tx: Tx, me: Caller, row: TimeEntry, tagIds: string[]): Promise<{ id: string; expiresAt: Date }> {
  const [t] = await tx
    .insert(timeEntryTombstones)
    .values({
      entryId: row.id,
      workspaceId: me.workspace.id,
      userId: row.userId,
      createdBy: row.createdBy,
      projectId: row.projectId,
      description: row.description,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      billable: row.billable,
      createdAt: row.createdAt,
      tagIds,
      deletedBy: me.user.id,
      expiresAt: sql`now() + make_interval(secs => ${UNDO_WINDOW_SECONDS})`,
    })
    .returning({ id: timeEntryTombstones.id, expiresAt: timeEntryTombstones.expiresAt });
  if (!t) throw new Error("tombstone insert returned nothing");
  return t;
}

/**
 * Deletes an entry the caller may act on. The row is kept for UNDO_WINDOW_SECONDS in a tombstone, and the answer is the
 * token that restoreEntry takes. Each delete of the same entry gets its own token.
 */
export async function deleteEntry(id: string): Promise<EntryResult<DeletedEntry>> {
  if (!UUID.test(id)) return fail("not_found", NOT_FOUND);
  const { db, me } = await caller();
  return db.transaction((tx) => removeIn(tx, me, id));
}

/** deleteEntry inside the caller's transaction. */
async function removeIn(tx: Tx, me: Caller, id: string): Promise<EntryResult<DeletedEntry>> {
  const row = await findForUpdate(tx, me, id);
  if (!row) return fail("not_found", NOT_FOUND);
  const tagIds = await currentTagIds(tx, me.workspace.id, row.id);
  await tx.delete(timeEntries).where(eq(timeEntries.id, row.id));
  const tombstone = await writeTombstone(tx, me, row, tagIds);
  return ok({ id: row.id, undoToken: tombstone.id, undoExpiresAt: tombstone.expiresAt });
}

/**
 * The session caller's entry writes, all in one open transaction. Each asks and checks what its stand-alone form does.
 * `userId` is whose entries these are: the caller, or a teammate the caller may act for. `create` adds to theirs.
 */
export type EntryWrites = {
  tx: Tx;
  userId: string;
  workspaceId: string;
  create: (input: CreateEntryInput) => Promise<EntryResult<TimeEntry> | NeedsConfirmation>;
  update: (id: string, patch: UpdateEntryPatch) => Promise<EntryResult<TimeEntry> | NeedsConfirmation>;
  remove: (id: string) => Promise<EntryResult<DeletedEntry>>;
};

/**
 * One transaction for a write that reads before it writes (the timesheet cell, CLK-28). The caller is the session's.
 * `ownerId` names whose entries to write (CLK-29), the caller's own when left out. It is a request, not a permission:
 * someone the caller may not act for is not found, and `fn` never runs.
 */
export async function entryTransaction<R>(fn: (writes: EntryWrites) => Promise<R>, ownerId?: string): Promise<R | EntryResult<never>> {
  const { db, me } = await caller();
  const userId = ownerId ?? me.user.id;
  return refTransaction(db, async (tx) => {
    if (!(await mayActFor(tx, me, userId))) return fail("not_found", MEMBER_CHANGE_MESSAGES.not_found);
    return fn({
      tx,
      userId,
      workspaceId: me.workspace.id,
      create: async (input) => {
        const parsed = createEntryInput.safeParse(input);
        return parsed.success ? createIn(tx, me, parsed.data, userId) : invalid(parsed.error);
      },
      update: async (id, patch) => {
        const parsed = updateEntryPatch.safeParse(patch);
        return parsed.success ? updateIn(tx, me, id, parsed.data) : invalid(parsed.error);
      },
      remove: (id) => removeIn(tx, me, id),
    });
  });
}

/** Whether the caller may act on `ownerId`'s entries: their own, or as owner or admin those of someone still in the workspace. */
async function mayActFor(tx: Tx, me: Caller, ownerId: string): Promise<boolean> {
  if (ownerId === me.user.id) return true;
  if (!canManageTeam(me.role)) return false;
  const [member] = await tx
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, me.workspace.id), eq(workspaceMembers.userId, ownerId)))
    .limit(1);
  return !!member;
}

const RUNNING_CONFLICT = "Another timer is running. Stop it before restoring this one.";

/** Thrown out of the restore transaction for every non-ok outcome, so the tombstone's DELETE rolls back with it. */
class RestoreAborted extends Error {
  constructor(readonly result: EntryResult<never>) {
    super("restore aborted");
  }
}

/** Re-inserts the entry a consumed tombstone held, using only the tombstone's values. */
async function restoreFromTombstone(tx: Tx, me: Caller, t: TimeEntryTombstone): Promise<EntryResult<TimeEntry>> {
  if (!(await mayActFor(tx, me, t.userId))) return fail("not_found", UNDO_GONE);
  await lockUserTimer(tx, t.userId);
  if (!(await holdAccount(tx, t.userId))) return fail("not_found", UNDO_GONE);
  if (!t.endedAt) {
    const problem = runningProblem(t.startedAt, await dbNow(tx));
    if (problem) return { ok: false, code: "invalid", error: problem, fieldErrors: { startedAt: [problem] } };
    const [running] = await tx
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(and(eq(timeEntries.userId, t.userId), isNull(timeEntries.endedAt)))
      .limit(1);
    if (running) return fail("conflict", RUNNING_CONFLICT);
  }
  const refs = { projectId: t.projectId, tagIds: t.tagIds };
  const checked = await checkRefs(tx, t.workspaceId, refs, refs);
  if (!checked.ok) return checked.result;
  const [entry] = await tx
    .insert(timeEntries)
    .values({
      id: t.entryId,
      workspaceId: t.workspaceId,
      userId: t.userId,
      createdBy: t.createdBy,
      projectId: t.projectId,
      description: t.description,
      startedAt: t.startedAt,
      endedAt: t.endedAt,
      durationSeconds: t.endedAt ? secondsBetween(t.startedAt, t.endedAt) : null,
      billable: t.billable,
      createdAt: t.createdAt,
    })
    .onConflictDoNothing({ target: timeEntries.id })
    .returning();
  if (!entry) return fail("conflict", "This entry already exists.");
  if (t.tagIds.length) await replaceTags(tx, t.workspaceId, entry.id, t.tagIds);
  return ok(entry);
}

/**
 * Undo for deleteEntry. `undoToken` comes from the client and is only a lookup key: it selects the tombstone this caller
 * wrote in this workspace that has not expired, and nothing else the client sends is read. The tombstone is taken with
 * DELETE ... RETURNING, which locks the row like FOR UPDATE does but needs no UPDATE privilege. The entry comes back
 * exactly as it was deleted, with its id, owner, project and tags, and the token is used up. A failed restore (another
 * timer running, a deleted project) throws out of the transaction, which puts the tombstone back: it writes nothing and
 * leaves the token usable until it expires. Every miss, whatever the reason, answers the same not_found.
 */
export async function restoreEntry(undoToken: unknown): Promise<EntryResult<TimeEntry>> {
  if (typeof undoToken !== "string" || !UUID.test(undoToken)) return fail("not_found", UNDO_GONE);
  const { db, me } = await caller();
  try {
    return await refTransaction(db, async (tx) => {
      const [t] = await tx
        .delete(timeEntryTombstones)
        .where(
          and(
            eq(timeEntryTombstones.id, undoToken),
            eq(timeEntryTombstones.workspaceId, me.workspace.id),
            eq(timeEntryTombstones.deletedBy, me.user.id),
            gt(timeEntryTombstones.expiresAt, sql`now()`),
          ),
        )
        .returning();
      if (!t) return fail("not_found", UNDO_GONE);
      const restored = await restoreFromTombstone(tx, me, t);
      if (!restored.ok) throw new RestoreAborted(restored);
      return restored;
    });
  } catch (err) {
    if (err instanceof RestoreAborted) return err.result;
    if (isRunningConflict(err)) return fail("conflict", RUNNING_CONFLICT);
    throw err;
  }
}

/**
 * Entries (with their project and tags) that start in [from, to), newest first; entries that start together, oldest
 * created first (a duplicate sorts right after its original). Defaults to the caller's own; owners and admins may pass the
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
    NEWEST_FIRST,
  );
  return ok(rows);
}
