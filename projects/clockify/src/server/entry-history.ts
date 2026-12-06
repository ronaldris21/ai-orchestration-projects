import "server-only";
// Read-only helper for the tracker's entry list (CLK-8). Same access as listEntries' default: the caller's own
// entries in the current workspace.
import { and, eq, isNotNull, lt } from "drizzle-orm";
import { getDb } from "@/db/client";
import { timeEntries } from "@/db/schema";
import { getContext } from "./context";

/** Whether the caller has a finished entry that starts before `before`. One indexed row lookup. */
export async function hasFinishedEntriesBefore(before: Date): Promise<boolean> {
  const { user, workspace } = await getContext();
  const [row] = await getDb()
    .select({ id: timeEntries.id })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.workspaceId, workspace.id),
        eq(timeEntries.userId, user.id),
        lt(timeEntries.startedAt, before),
        isNotNull(timeEntries.endedAt),
      ),
    )
    .limit(1);
  return row !== undefined;
}
