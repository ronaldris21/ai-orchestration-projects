import "server-only";
// Team management: members, roles, invites, workspace name. Every function takes the caller's context (from
// getContext(), i.e. the session) and only ever reads or writes rows of ctx.workspace.id.
import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { user, workspaceInvites, workspaceMembers, workspaces, type WorkspaceRole } from "@/db/schema";
import { canManageTeam, isAssignableRole, memberChangeDenied } from "./roles";
import { refuseReservedEmail } from "./reserved-email";
import { UUID, type Db } from "./workspaces";

export type TeamContext = { user: { id: string }; workspace: { id: string }; role: WorkspaceRole };
export type Result<T = undefined> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type Member = { userId: string; name: string; email: string; role: WorkspaceRole };

/** Members of the caller's workspace, owner first. Any member may see the list. */
export async function listMembers(db: Db, ctx: TeamContext): Promise<Member[]> {
  const rows = await db
    .select({ userId: user.id, name: user.name, email: user.email, role: workspaceMembers.role })
    .from(workspaceMembers)
    .innerJoin(user, eq(user.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, ctx.workspace.id))
    .orderBy(asc(workspaceMembers.createdAt));
  const rank = { owner: 0, admin: 1, member: 2 } as const;
  return rows.sort((a, b) => rank[a.role] - rank[b.role]);
}

export type PendingInvite = { id: string; email: string; role: WorkspaceRole; token: string; expiresAt: Date };

/** Unaccepted, unexpired invites of the caller's workspace. Managers only (the token is a secret). */
export async function listInvites(db: Db, ctx: TeamContext): Promise<PendingInvite[]> {
  if (!canManageTeam(ctx.role)) return [];
  return db
    .select({ id: workspaceInvites.id, email: workspaceInvites.email, role: workspaceInvites.role, token: workspaceInvites.token, expiresAt: workspaceInvites.expiresAt })
    .from(workspaceInvites)
    .where(and(eq(workspaceInvites.workspaceId, ctx.workspace.id), isNull(workspaceInvites.acceptedAt), gt(workspaceInvites.expiresAt, new Date())))
    .orderBy(asc(workspaceInvites.createdAt));
}

export async function createInvite(db: Db, ctx: TeamContext, rawEmail: string, role: unknown): Promise<Result<{ token: string }>> {
  if (!canManageTeam(ctx.role)) return fail("Only owners and admins can invite people.");
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254 || refuseReservedEmail(email)) return fail("Enter a valid email address.");
  if (!isAssignableRole(role)) return fail("That role can't be assigned.");
  const [existing] = await db
    .select({ id: user.id })
    .from(workspaceMembers)
    .innerJoin(user, eq(user.id, workspaceMembers.userId))
    .where(and(eq(workspaceMembers.workspaceId, ctx.workspace.id), eq(sql`lower(${user.email})`, email)))
    .limit(1);
  if (existing) return fail("That person is already a member of this workspace.");
  const token = randomBytes(24).toString("base64url");
  await db.insert(workspaceInvites).values({
    workspaceId: ctx.workspace.id,
    email,
    role,
    token,
    invitedBy: ctx.user.id,
    expiresAt: new Date(Date.now() + INVITE_TTL_MS),
  });
  return ok({ token });
}

export async function revokeInvite(db: Db, ctx: TeamContext, inviteId: string): Promise<Result> {
  if (!canManageTeam(ctx.role)) return fail("Only owners and admins can revoke invites.");
  if (!UUID.test(inviteId)) return fail("Invite not found.");
  await db.delete(workspaceInvites).where(and(eq(workspaceInvites.id, inviteId), eq(workspaceInvites.workspaceId, ctx.workspace.id)));
  return ok(undefined);
}

async function targetRole(db: Db, ctx: TeamContext, targetId: string): Promise<WorkspaceRole | null> {
  const [row] = await db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, ctx.workspace.id), eq(workspaceMembers.userId, targetId)))
    .limit(1);
  return row?.role ?? null;
}

export async function changeRole(db: Db, ctx: TeamContext, targetId: string, newRole: unknown): Promise<Result> {
  if (!canManageTeam(ctx.role)) return fail("Only owners and admins can manage the team.");
  const current = await targetRole(db, ctx, targetId);
  if (!current) return fail("Member not found.");
  const denied = memberChangeDenied({ kind: "role", actorId: ctx.user.id, actorRole: ctx.role, targetId, targetRole: current, newRole: newRole as WorkspaceRole });
  if (denied) return fail(denied);
  await db
    .update(workspaceMembers)
    .set({ role: newRole as WorkspaceRole })
    .where(and(eq(workspaceMembers.workspaceId, ctx.workspace.id), eq(workspaceMembers.userId, targetId)));
  return ok(undefined);
}

export async function removeMember(db: Db, ctx: TeamContext, targetId: string): Promise<Result> {
  if (!canManageTeam(ctx.role)) return fail("Only owners and admins can manage the team.");
  const current = await targetRole(db, ctx, targetId);
  if (!current) return fail("Member not found.");
  const denied = memberChangeDenied({ kind: "remove", actorId: ctx.user.id, actorRole: ctx.role, targetId, targetRole: current });
  if (denied) return fail(denied);
  await db.delete(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, ctx.workspace.id), eq(workspaceMembers.userId, targetId)));
  return ok(undefined);
}

export async function renameWorkspace(db: Db, ctx: TeamContext, rawName: string): Promise<Result> {
  if (!canManageTeam(ctx.role)) return fail("Only owners and admins can change workspace settings.");
  const name = rawName.trim();
  if (!name || name.length > 80) return fail("Workspace name must be 1–80 characters.");
  await db.update(workspaces).set({ name }).where(eq(workspaces.id, ctx.workspace.id));
  return ok(undefined);
}

export type InvitePreview = { workspaceName: string; email: string; role: WorkspaceRole };

/** What an invite link points at, if it is still valid. */
export async function previewInvite(db: Db, token: string): Promise<InvitePreview | null> {
  const [row] = await db
    .select({ workspaceName: workspaces.name, email: workspaceInvites.email, role: workspaceInvites.role })
    .from(workspaceInvites)
    .innerJoin(workspaces, eq(workspaces.id, workspaceInvites.workspaceId))
    .where(and(eq(workspaceInvites.token, token), isNull(workspaceInvites.acceptedAt), gt(workspaceInvites.expiresAt, new Date())))
    .limit(1);
  return row ?? null;
}

/** Joins the signed-in user to the invite's workspace. The invite must be addressed to their email. */
export async function acceptInvite(db: Db, me: { id: string; email: string }, token: string): Promise<Result<{ workspaceId: string }>> {
  return db.transaction(async (tx) => {
    const [inv] = await tx
      .select()
      .from(workspaceInvites)
      .where(and(eq(workspaceInvites.token, token), isNull(workspaceInvites.acceptedAt), gt(workspaceInvites.expiresAt, new Date())))
      .for("update")
      .limit(1);
    if (!inv) return fail("This invite link is invalid or has expired.");
    if (inv.email !== me.email.trim().toLowerCase()) return fail(`This invite was sent to a different email address. Log in as that address to accept it.`);
    await tx.insert(workspaceMembers).values({ workspaceId: inv.workspaceId, userId: me.id, role: inv.role }).onConflictDoNothing();
    await tx.update(workspaceInvites).set({ acceptedAt: new Date() }).where(eq(workspaceInvites.id, inv.id));
    return ok({ workspaceId: inv.workspaceId });
  });
}
