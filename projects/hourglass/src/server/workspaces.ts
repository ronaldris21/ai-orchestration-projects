import "server-only";
// Workspace lookups that back getContext(). They take the db and ids explicitly so integration tests can call them.
import { and, asc, eq, isNull } from "drizzle-orm";
import type { getDb } from "@/db/client";
import { workspaceMembers, workspaces, type WorkspaceRole } from "@/db/schema";

export type Db = ReturnType<typeof getDb>;
export type WorkspaceMembership = { workspace: { id: string; name: string }; role: WorkspaceRole };

/** Not deleted. Every query that turns a membership or an invite into access uses it. */
export const liveWorkspace = () => isNull(workspaces.purgeAt);

/** Every workspace the user belongs to, oldest membership first. */
export async function listMemberships(db: Db, userId: string): Promise<WorkspaceMembership[]> {
  const rows = await db
    .select({ id: workspaces.id, name: workspaces.name, role: workspaceMembers.role })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.userId, userId), liveWorkspace()))
    .orderBy(asc(workspaceMembers.createdAt), asc(workspaces.name));
  return rows.map((r) => ({ workspace: { id: r.id, name: r.name }, role: r.role }));
}

/**
 * The workspace a session acts in: the session's active workspace if the user is still a member of it, otherwise their
 * oldest membership. Null when the user belongs to no workspace.
 */
export async function resolveMembership(db: Db, userId: string, activeWorkspaceId: string | null | undefined): Promise<WorkspaceMembership | null> {
  if (activeWorkspaceId && UUID.test(activeWorkspaceId)) {
    const [row] = await db
      .select({ id: workspaces.id, name: workspaces.name, role: workspaceMembers.role })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.workspaceId, activeWorkspaceId), liveWorkspace()))
      .limit(1);
    if (row) return { workspace: { id: row.id, name: row.name }, role: row.role };
  }
  const [first] = await listMemberships(db, userId);
  return first ?? null;
}

/** Creates a workspace with `userId` as its owner. Returns the new workspace id. */
export async function createWorkspace(db: Db, userId: string, name: string): Promise<string> {
  return db.transaction(async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name }).returning({ id: workspaces.id });
    if (!ws) throw new Error("workspace insert returned nothing");
    await tx.insert(workspaceMembers).values({ workspaceId: ws.id, userId, role: "owner" });
    return ws.id;
  });
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
