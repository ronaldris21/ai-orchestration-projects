import "server-only";
// The timesheet (CLK-28): a week of entries, and one cell edit of the finished entries of one project on one local day. It
// is the caller's own week, or for an owner or admin a teammate's (CLK-29), whose days are split in the teammate's zone.
// The client sends the day, the project, the typed value, what it saw in the cell and at most whose week it wants; who may
// have that comes from the session's role and workspace. Every write goes through time-entries.ts, so it asks about
// overlaps and future starts like the tracker's.
import { and, asc, eq, gt, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { timeEntries, user } from "@/db/schema";
import { parseCalendarParams, visibleDates } from "@/lib/calendar/nav";
import { createFormatter, displayPrefs } from "@/lib/format";
import { line } from "@/lib/input";
import { isCivilDate } from "@/lib/reports/summary-url";
import { addDays, startOfLocalDay } from "@/lib/time";
import { cellSeconds, MAX_CELL_TEXT, placeStart, planCellEdit, type CellEntry, type CellPlan } from "@/lib/timesheet/cells";
import { getContext } from "./context";
import type { EntryView, Executor } from "./entry-refs";
import { listMembers, type Member } from "./members";
import { canManageTeam } from "./roles";
import { entryTransaction, listEntries, type EntryResult, type EntryWrites, type NeedsConfirmation } from "./time-entries";
import { MAX_ENTRY_SECONDS } from "./time-entry-input";

const MAX_SEEN_ENTRIES = 500;

const cellInput = z.strictObject({
  date: z.string().max(10).refine(isCivilDate, "Pick a date."),
  projectId: z.uuid().nullable(),
  memberId: line(200).min(1).optional(),
  value: z.string().max(MAX_CELL_TEXT, "That isn't a duration."),
  seen: z.strictObject({ ids: z.array(z.uuid()).max(MAX_SEEN_ENTRIES), seconds: z.int().min(0) }),
  confirmed: z.boolean().optional(),
});
type Cell = z.output<typeof cellInput>;

/** `undoToken` is set when the edit deleted an entry. */
export type CellSaved = EntryResult<{ undoToken: string | null }> | NeedsConfirmation;

type DayEntry = { id: string; projectId: string | null; startedAt: Date; endedAt: Date; seconds: number };

const STALE = "This day changed somewhere else. Check the new value and type again.";
const SAVED: CellSaved = { ok: true, value: { undoToken: null } };

/** The owner's finished entries that have time on the day [from, to), oldest first, locked until the save ends. */
async function dayEntries({ tx, userId, workspaceId }: EntryWrites, from: Date, to: Date): Promise<DayEntry[]> {
  const rows = await tx
    .select({ id: timeEntries.id, projectId: timeEntries.projectId, startedAt: timeEntries.startedAt, endedAt: timeEntries.endedAt, seconds: timeEntries.durationSeconds })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.workspaceId, workspaceId),
        eq(timeEntries.userId, userId),
        lt(timeEntries.startedAt, to),
        gt(timeEntries.startedAt, new Date(from.getTime() - MAX_ENTRY_SECONDS * 1000)),
        gt(timeEntries.endedAt, from),
      ),
    )
    .orderBy(asc(timeEntries.startedAt), asc(timeEntries.id))
    .for("update");
  return rows.flatMap((r) => (r.endedAt && r.seconds !== null ? [{ ...r, endedAt: r.endedAt, seconds: r.seconds }] : []));
}

async function zoneOf(ex: Executor, userId: string): Promise<string> {
  const [row] = await ex.select({ timeZone: user.timezone }).from(user).where(eq(user.id, userId)).limit(1);
  return row!.timeZone;
}

const weekParams = z.object({
  /** A day of the week to show; anything too long or not a string means this week, as a bad date does. */
  week: line(10).optional().catch(undefined),
  /** Whose week. Anything but one id is refused, never read as the caller's own. */
  member: line(200).min(1).optional(),
});

export type TimesheetWeek = {
  /** Null on the caller's own week. */
  teammate: Member | null;
  /** Whom else an owner or admin can pick; null for a member, who gets no selector. */
  teammates: Member[] | null;
  /** The zone that splits the week into days: its owner's. */
  timeZone: string;
  date: string;
  dates: string[];
  entries: EntryView[];
};

/** The week the page asks for, or null when the caller may not see it: answer that as not found. */
export async function readTimesheet(params: unknown, now = new Date()): Promise<TimesheetWeek | null> {
  const parsed = weekParams.safeParse(params);
  if (!parsed.success) return null;
  const ctx = await getContext();
  const { week, member } = parsed.data;
  const teammates = canManageTeam(ctx.role) ? (await listMembers(getDb(), ctx)).filter((m) => m.userId !== ctx.user.id) : null;
  const userId = member === ctx.user.id ? undefined : member;
  const teammate = userId === undefined ? null : teammates?.find((m) => m.userId === userId);
  if (teammate === undefined) return null;
  const format = createFormatter(displayPrefs(ctx.user));
  const timeZone = teammate ? await zoneOf(getDb(), teammate.userId) : format.timeZone;
  const { date } = parseCalendarParams({ date: week }, { now, timeZone });
  const dates = visibleDates("week", date, format.weekStartsOn);
  const entries = await listEntries({ from: startOfLocalDay(dates[0]!, timeZone), to: startOfLocalDay(addDays(dates[dates.length - 1]!, 1), timeZone), userId });
  if (!entries.ok) throw new Error(`timesheet entries: ${entries.error}`);
  return { teammate, teammates, timeZone, date, dates, entries: entries.value };
}

const sameCell = (cell: readonly CellEntry[], seen: Cell["seen"]): boolean =>
  cell.length === seen.ids.length && cellSeconds(cell) === seen.seconds && cell.every((e) => seen.ids.includes(e.id));

type Target = { cell: Cell; day: DayEntry[]; timeZone: string };

async function write(writes: EntryWrites, plan: CellPlan, { cell, day, timeZone }: Target): Promise<CellSaved> {
  const { date, projectId, confirmed } = cell;
  switch (plan.kind) {
    case "none":
      return SAVED;
    case "refuse":
    case "invalid":
      return { ok: false, code: "invalid", error: plan.message };
    case "create": {
      const startAt = placeStart(date, day, timeZone);
      const r = await writes.create({ projectId, startAt, endAt: new Date(startAt.getTime() + plan.seconds * 1000), confirmed });
      return r.ok ? SAVED : r;
    }
    case "update": {
      const { startedAt } = day.find((e) => e.id === plan.id)!;
      // Both sides: one alone that makes a day or longer is taken for an unseen move (CLK-418).
      const r = await writes.update(plan.id, { startAt: startedAt, endAt: new Date(startedAt.getTime() + plan.seconds * 1000), confirmed });
      return r.ok ? SAVED : r;
    }
    case "delete": {
      const r = await writes.remove(plan.id);
      return r.ok ? { ok: true, value: { undoToken: r.value.undoToken } } : r;
    }
  }
}

/**
 * Saves what the caller typed into a cell of their own week, or of `memberId`'s ("not_found" when they may not). Nothing is written when the cell no longer holds what the caller saw
 * ("conflict"), or when the write wants a yes first (`NeedsConfirmation`, resend with `confirmed: true`).
 */
export async function saveTimesheetCell(input: unknown): Promise<CellSaved> {
  const parsed = cellInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const cell = parsed.data;
  const me = (await getContext()).user;
  const format = createFormatter(displayPrefs(me));
  return entryTransaction(async (writes) => {
    const timeZone = writes.userId === me.id ? format.timeZone : await zoneOf(writes.tx, writes.userId);
    const from = startOfLocalDay(cell.date, timeZone);
    const to = startOfLocalDay(addDays(cell.date, 1), timeZone);
    // One cell save per entry owner at a time: two cells of a day saved together must not both start at 09:00.
    await writes.tx.execute(sql`select pg_advisory_xact_lock(hashtext('hourglass.timesheet'), hashtext(${writes.userId}))`);
    const day = await dayEntries(writes, from, to);
    const mine = day
      .filter((e) => e.projectId === cell.projectId && e.startedAt.getTime() >= from.getTime())
      .map(({ id, seconds }) => ({ id, seconds }));
    if (!sameCell(mine, cell.seen)) return { ok: false, code: "conflict", error: STALE } as const;
    return write(writes, planCellEdit(mine, cell.value, format), { cell, day, timeZone });
  }, cell.memberId);
}
