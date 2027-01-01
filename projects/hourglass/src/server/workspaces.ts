import "server-only";
// Workspace lookups that back getContext(). They take the db and ids explicitly so integration tests can call them.
import { and, asc, eq, isNull } from "drizzle-orm";
import type { getDb } from "@/db/client";
import { user, workspaceMembers, workspaces, type WorkspaceRole } from "@/db/schema";
import type { Tx } from "./entry-refs";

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

/**
 * Holds the person's account until the transaction ends. False when it was deleted. Waits for a deletion in progress, so
 * a request that was let in before it can't write for the person after it (docs/security.md, "Deleting an account").
 */
export async function holdAccount(tx: Tx, userId: string): Promise<boolean> {
  const held = await tx.select({ id: user.id }).from(user).where(and(eq(user.id, userId), isNull(user.deletedAt))).for("key share");
  return held.length > 0;
}

/** For a request the person made themselves: it fails, and their next page is the login. */
export async function requireAccount(tx: Tx, userId: string): Promise<void> {
  if (!(await holdAccount(tx, userId))) throw new Error("this account was deleted");
}

/** Creates a workspace with `userId` as its owner. Returns the new workspace id. */
export async function createWorkspace(db: Db, userId: string, name: string): Promise<string> {
  return db.transaction(async (tx) => {
    await requireAccount(tx, userId);
    const [ws] = await tx.insert(workspaces).values({ name }).returning({ id: workspaces.id });
    if (!ws) throw new Error("workspace insert returned nothing");
    await tx.insert(workspaceMembers).values({ workspaceId: ws.id, userId, role: "owner" });
    return ws.id;
  });
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
