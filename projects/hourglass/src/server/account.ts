import "server-only";
// The signed-in user's own account: their workspaces, the active one, their profile, and joining by invite. These
// run with a session but possibly without a workspace (e.g. /welcome), so they take the Session from getSession().
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { session as sessionTable, timeEntries, user, workspaceMembers, workspaces } from "@/db/schema";
import type { Preferences } from "@/lib/format";
import type { Session } from "./context";
import { rememberWorkspace } from "./last-workspace";
import { acceptInvite, type Result } from "./members";
import { createWorkspace, listMemberships, liveWorkspace, resolveMembership } from "./workspaces";

async function setActiveWorkspace(s: Session, workspaceId: string) {
  await getDb()
    .update(sessionTable)
    .set({ activeWorkspaceId: workspaceId })
    .where(and(eq(sessionTable.id, s.sessionId), eq(sessionTable.userId, s.user.id)));
  await rememberWorkspace(s.user.id, workspaceId);
}

/** The workspaces the signed-in user belongs to, oldest membership first. */
export async function getMyWorkspaces(s: Session): Promise<{ id: string; name: string }[]> {
  return (await listMemberships(getDb(), s.user.id)).map((m) => m.workspace);
}

/** Makes `workspaceId` the session's active workspace if the user is a member of it. Returns whether it switched. */
export async function switchActiveWorkspace(s: Session, workspaceId: string): Promise<boolean> {
  const mine = await listMemberships(getDb(), s.user.id);
  if (!mine.some((m) => m.workspace.id === workspaceId)) return false;
  await setActiveWorkspace(s, workspaceId);
  return true;
}

/** Creates a workspace owned by the signed-in user and makes it active. */
export async function createWorkspaceForSession(s: Session, name: string): Promise<string> {
  const id = await createWorkspace(getDb(), s.user.id, name);
  await setActiveWorkspace(s, id);
  return id;
}

/** Updates the signed-in user's own name, time zone and display preferences (validated by the caller). Not once the account is deleted. */
export async function updateMyProfile(s: Session, fields: { name: string; timezone: string } & Preferences): Promise<void> {
  await getDb().update(user).set(fields).where(and(eq(user.id, s.user.id), isNull(user.deletedAt)));
}

/** Accepts an invite addressed to the signed-in user's email and switches to that workspace. */
export async function acceptInviteForSession(s: Session, token: string): Promise<Result<{ workspaceId: string }>> {
  const res = await acceptInvite(getDb(), s.user, token);
  if (res.ok) await setActiveWorkspace(s, res.value.workspaceId);
  return res;
}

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
