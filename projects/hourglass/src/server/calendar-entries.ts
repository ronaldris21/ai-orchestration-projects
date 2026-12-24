import "server-only";
// The calendar's read of time entries (CLK-26). Read only: every write goes through time-entries.ts.
// - The caller's own entries in the current workspace, whatever their role: the calendar is the caller's own week, like the tracker.
// - An entry belongs to a range when it has time in it: it starts before the range ends and ends after the range starts
//   (a running timer has no end yet). That is wider than the tracker's "starts in the range", so an entry that began the
//   night before is still drawn on its second day.
// - No entry is longer than 999 hours, so the start is bounded below too and the index range stays small however much
//   history the user has.
import { and, asc, desc, eq, gt, gte, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import type { CalendarEntry } from "@/components/calendar/types";
import { getDb } from "@/db/client";
import { timeEntries } from "@/db/schema";
import { getContext } from "./context";
import { displayRefs, loadEntryViews } from "./entry-refs";
import type { EntryResult } from "./time-entries";
import { inputDate, MAX_ENTRY_SECONDS } from "./time-entry-input";

const MAX_RANGE_MS = 8 * 86_400_000;

const rangeInput = z
  .object({ from: inputDate, to: inputDate })
  .refine((r) => r.to.getTime() > r.from.getTime(), "The range must end after it starts.")
  .refine((r) => r.to.getTime() - r.from.getTime() <= MAX_RANGE_MS, "The range is longer than 8 days.");

/** The caller's entries that have time in [from, to), oldest start first, with their project and tags. */
export async function listCalendarEntries(input: { from: Date; to: Date }): Promise<EntryResult<CalendarEntry[]>> {
  const parsed = rangeInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message ?? "Invalid range." };
  const { from, to } = parsed.data;
  const earliestStart = new Date(from.getTime() - MAX_ENTRY_SECONDS * 1000);
  const ctx = await getContext();
  const rows = await loadEntryViews(
    getDb(),
    and(
      eq(timeEntries.workspaceId, ctx.workspace.id),
      eq(timeEntries.userId, ctx.user.id),
      lt(timeEntries.startedAt, to),
      or(isNull(timeEntries.endedAt), and(gte(timeEntries.startedAt, earliestStart), gt(timeEntries.endedAt, from))),
    ),
    [asc(timeEntries.startedAt), asc(timeEntries.createdAt), desc(timeEntries.id)],
  );
  const entries = rows.map((e) => ({
    id: e.id,
    description: e.description,
    billable: e.billable,
    startedAt: e.startedAt,
    endedAt: e.endedAt,
    durationSeconds: e.durationSeconds,
    ...displayRefs(e),
  }));
  return { ok: true, value: entries };
}
