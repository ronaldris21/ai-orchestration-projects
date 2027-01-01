import "server-only";
// `ctx.role` is the role at the start of the request, which is enough for a read. A change reads the role again here,
// inside its transaction. Lock order: workspace, then membership rows in user_id order, then project.
// Rules: docs/schema-contract.md, "Money".
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { workspaceMembers, workspaces, type WorkspaceRole } from "@/db/schema";
import type { TeamContext } from "./members";
import { canManageTeam } from "./roles";
import { type Db, liveWorkspace } from "./workspaces";

export const SETTINGS_FORBIDDEN = "Only owners and admins can change workspace settings.";

/**
 * Locks membership rows until the transaction ends and returns each person's role now; someone who is not a member is
 * absent. Always in user_id order and in one statement, so changes that lock several people queue instead of
 * deadlocking. "share" keeps the roles as they are; "update" is for changing them.
 */
export async function lockMembers(tx: Tx, workspaceId: string, userIds: string[], strength: "share" | "update"): Promise<Map<string, WorkspaceRole>> {
  const rows = await tx
    .select({ userId: workspaceMembers.userId, role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), inArray(workspaceMembers.userId, userIds)))
    .orderBy(asc(workspaceMembers.userId))
    .for(strength);
  return new Map(rows.map((r) => [r.userId, r.role]));
}

/**
 * Runs an owner's or admin's change to workspace settings with the workspace row locked, so those changes run one at a
 * time (NO KEY UPDATE lets a new entry's foreign-key check on the row through). The role that counts is the one held
 * once that lock is ours, not the one the request started with. Null when it doesn't allow the change, or the workspace
 * is gone or deleted. `memberId`: a person the change is about, locked in the same statement as the caller.
 */
export async function changeSettings<T extends object>(db: Db, ctx: TeamContext, run: (tx: Tx, currency: string) => Promise<T>, memberId?: string): Promise<T | null> {
  if (!canManageTeam(ctx.role)) return null;
  return db.transaction(async (tx) => {
    const [workspace] = await tx.select({ currency: workspaces.currency }).from(workspaces).where(and(eq(workspaces.id, ctx.workspace.id), liveWorkspace())).for("no key update");
    if (!workspace) return null;
    const people = memberId === undefined ? [ctx.user.id] : [ctx.user.id, memberId];
    const role = (await lockMembers(tx, ctx.workspace.id, people, "share")).get(ctx.user.id);
    return role && canManageTeam(role) ? run(tx, workspace.currency) : null;
  });
}
