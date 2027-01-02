import "server-only";
// The time tracker's part of deleting a workspace (CLK-445). The base takes it from src/config/workspace-contents.ts.
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import type { Db, Tx } from "@/db/client";
import { clients, projects, timeEntries } from "@/db/schema";
import { MAX_ENTRY_SECONDS } from "./time-entry-input";
import type { Held } from "./workspace-deletion";

/** How much there is of what people would miss. The caller has checked who asks. */
export async function heldIn(db: Db, workspaceId: string): Promise<Held[]> {
  const [entries, projectCount, clientCount] = await Promise.all([
    db.$count(timeEntries, eq(timeEntries.workspaceId, workspaceId)),
    db.$count(projects, eq(projects.workspaceId, workspaceId)),
    db.$count(clients, eq(clients.workspaceId, workspaceId)),
  ]);
  return [
    { count: entries, one: "time entry", many: "time entries" },
    { count: projectCount, one: "project", many: "projects" },
    { count: clientCount, one: "client", many: "clients" },
  ];
}

/**
 * Ends the workspace's running timers now, or at their 999-hour mark if that came first. One that is started at the
 * same moment may stay running: it blocks nobody's next start, and it goes with the rest.
 */
export async function endWork(tx: Tx, workspaceId: string): Promise<void> {
  const now = sql`date_trunc('second', now())`;
  const end = sql`least(${now}, ${timeEntries.startedAt} + ${MAX_ENTRY_SECONDS}::int * interval '1 second')`;
  await tx
    .update(timeEntries)
    .set({ endedAt: end, durationSeconds: sql`extract(epoch from ${end} - ${timeEntries.startedAt})::int` })
    .where(and(eq(timeEntries.workspaceId, workspaceId), isNull(timeEntries.endedAt), lt(timeEntries.startedAt, now)));
}
