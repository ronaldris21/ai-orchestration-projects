import "server-only";
// Read-only helpers for the tracker's entry list (CLK-8). Same access as listEntries' default: the caller's own
// entries in the current workspace.
import { and, eq, gte, isNotNull, lt } from "drizzle-orm";
import type { EntryView } from "@/components/tracker/entry-row";
import { getDb } from "@/db/client";
import { timeEntries } from "@/db/schema";
import { weekStartsOn } from "@/lib/format";
import { addDays, localDate, startOfWeekDate } from "@/lib/time";
import { getContext, type Context } from "./context";
import { loadEntryViews, NEWEST_FIRST } from "./entry-refs";
import { finishedRow } from "./entry-row";

/** Where the list ends ("YYYY-MM-DD", exclusive): the first day of the user's next week. */
export function entryListEnd(user: Pick<Context["user"], "timezone" | "prefs">): string {
  return addDays(startOfWeekDate(localDate(new Date(), user.timezone), weekStartsOn(user.prefs.weekStart)), 7);
}

async function mine() {
  const { user, workspace } = await getContext();
  return [eq(timeEntries.workspaceId, workspace.id), eq(timeEntries.userId, user.id), isNotNull(timeEntries.endedAt)];
}

/** The caller's finished entries that start in [from, to), as listEntries orders them, over any length of time. */
export async function listFinishedEntries(from: Date, to: Date): Promise<EntryView[]> {
  const where = and(...(await mine()), gte(timeEntries.startedAt, from), lt(timeEntries.startedAt, to));
  return (await loadEntryViews(getDb(), where, NEWEST_FIRST)).flatMap((e) => finishedRow(e) ?? []);
}

/** Whether the caller has a finished entry that starts before `before`. One indexed row lookup. */
export async function hasFinishedEntriesBefore(before: Date): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: timeEntries.id })
    .from(timeEntries)
    .where(and(...(await mine()), lt(timeEntries.startedAt, before)))
    .limit(1);
  return row !== undefined;
}
