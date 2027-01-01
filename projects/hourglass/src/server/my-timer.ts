import "server-only";
// The one timer a person may have running, wherever it runs. It takes the Session from getSession().
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { timeEntries, workspaceMembers, workspaces } from "@/db/schema";
import type { Session } from "./context";
import { liveWorkspace, resolveMembership } from "./workspaces";

/**
 * The person's own running timer, in whatever workspace it runs: there is one per person. Its name comes through their
 * own membership, so it is null for a workspace they are no longer in or that is deleted. `here`: it runs in the workspace they are in now.
 */
export async function findMyTimer(s: Session): Promise<{ id: string; workspaceName: string | null; here: boolean } | null> {
  const [timer] = await getDb()
    .select({ id: timeEntries.id, workspaceId: timeEntries.workspaceId, workspaceName: workspaces.name })
    .from(timeEntries)
    .leftJoin(workspaceMembers, and(eq(workspaceMembers.workspaceId, timeEntries.workspaceId), eq(workspaceMembers.userId, s.user.id)))
    .leftJoin(workspaces, and(eq(workspaces.id, workspaceMembers.workspaceId), liveWorkspace()))
    .where(and(eq(timeEntries.userId, s.user.id), isNull(timeEntries.endedAt)))
    .limit(1);
  if (!timer) return null;
  const now = await resolveMembership(getDb(), s.user.id, s.activeWorkspaceId);
  return { id: timer.id, workspaceName: timer.workspaceName, here: now?.workspace.id === timer.workspaceId };
}
