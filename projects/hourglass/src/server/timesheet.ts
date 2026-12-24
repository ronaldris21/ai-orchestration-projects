import "server-only";
// One timesheet cell edit (CLK-28): the caller's own finished entries of one project on one local day. The client sends
// the day, the project, the typed value and what it saw in the cell; the entries, the owner and the zone come from here.
// Every write goes through time-entries.ts, so it asks about overlaps and future starts like the tracker's.
import { and, asc, eq, gt, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { timeEntries } from "@/db/schema";
import { createFormatter, displayPrefs } from "@/lib/format";
import { isCivilDate } from "@/lib/reports/summary-url";
import { addDays, startOfLocalDay } from "@/lib/time";
import { cellSeconds, MAX_CELL_TEXT, placeStart, planCellEdit, type CellEntry, type CellPlan } from "@/lib/timesheet/cells";
import { getContext } from "./context";
import { entryTransaction, type EntryResult, type EntryWrites, type NeedsConfirmation } from "./time-entries";
import { MAX_ENTRY_SECONDS } from "./time-entry-input";

const MAX_SEEN_ENTRIES = 500;

const cellInput = z.strictObject({
  date: z.string().max(10).refine(isCivilDate, "Pick a date."),
  projectId: z.uuid().nullable(),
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

/** The caller's finished entries that have time on the day [from, to), oldest first, locked until the save ends. */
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
      const r = await writes.update(plan.id, { endAt: new Date(startedAt.getTime() + plan.seconds * 1000), confirmed });
      return r.ok ? SAVED : r;
    }
    case "delete": {
      const r = await writes.remove(plan.id);
      return r.ok ? { ok: true, value: { undoToken: r.value.undoToken } } : r;
    }
  }
}

/**
 * Saves what the caller typed into a cell. Nothing is written when the cell no longer holds what the caller saw
 * ("conflict"), or when the write wants a yes first (`NeedsConfirmation`, resend with `confirmed: true`).
 */
export async function saveTimesheetCell(input: unknown): Promise<CellSaved> {
  const parsed = cellInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const cell = parsed.data;
  const format = createFormatter(displayPrefs((await getContext()).user));
  const { timeZone } = format;
  const from = startOfLocalDay(cell.date, timeZone);
  const to = startOfLocalDay(addDays(cell.date, 1), timeZone);
  return entryTransaction(async (writes) => {
    // One cell save of a user at a time: two cells of a day saved together must not both start at 09:00.
    await writes.tx.execute(sql`select pg_advisory_xact_lock(hashtext('hourglass.timesheet'), hashtext(${writes.userId}))`);
    const day = await dayEntries(writes, from, to);
    const mine = day
      .filter((e) => e.projectId === cell.projectId && e.startedAt.getTime() >= from.getTime())
      .map(({ id, seconds }) => ({ id, seconds }));
    if (!sameCell(mine, cell.seen)) return { ok: false, code: "conflict", error: STALE } as const;
    return write(writes, planCellEdit(mine, cell.value, format), { cell, day, timeZone });
  });
}
