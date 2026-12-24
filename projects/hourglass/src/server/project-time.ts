import "server-only";
// The Projects list's "Tracked" column (CLK-242): all-time stopped time per project.
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { timeEntries } from "@/db/schema";
import type { WorkspaceContext } from "./catalog-common";
import { canManageTeam } from "./roles";

type Viewer = WorkspaceContext & { user: { id: string } };

/**
 * Seconds of the stopped entries of each project that has any, in one query. Owners and admins get the workspace's
 * time; a member gets only their own. A running timer isn't counted.
 */
export async function trackedSecondsByProject(viewer: Viewer): Promise<Map<string, number>> {
  const rows = await getDb()
    .select({ projectId: timeEntries.projectId, seconds: sql<string>`coalesce(sum(${timeEntries.durationSeconds}), 0)::bigint` })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.workspaceId, viewer.workspace.id),
        canManageTeam(viewer.role) ? undefined : eq(timeEntries.userId, viewer.user.id),
        isNotNull(timeEntries.endedAt),
        isNotNull(timeEntries.projectId),
      ),
    )
    .groupBy(timeEntries.projectId);
  return new Map(rows.map((r) => [r.projectId!, Number(r.seconds)]));
}
