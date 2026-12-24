import "server-only";
// Team management: members, roles, invites, workspace name. Every function takes the caller's context (from
// getContext(), i.e. the session) and only ever reads or writes rows of ctx.workspace.id.
import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { user, workspaceInvites, workspaceMembers, workspaces, type WorkspaceRole } from "@/db/schema";
import type { Tx } from "./entry-refs";
import { canManageTeam, isAssignableRole, MEMBER_CHANGE_MESSAGES, memberChangeDenied, type MemberChangeError } from "./roles";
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

export type MemberChangeResult = { ok: true; value: undefined } | { ok: false; code: MemberChangeError; error: string };

const refuse = (code: MemberChangeError): MemberChangeResult => ({ ok: false, code, error: MEMBER_CHANGE_MESSAGES[code] });

/** Locks the actor's and target's membership rows (ordered by user_id, so crossing changes queue) and returns their current roles. */
async function lockPair(tx: Tx, workspaceId: string, actorId: string, targetId: string) {
  const rows = await tx
    .select({ userId: workspaceMembers.userId, role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), inArray(workspaceMembers.userId, [actorId, targetId])))
    .orderBy(asc(workspaceMembers.userId))
    .for("update");
  const roleOf = (id: string) => rows.find((r) => r.userId === id)?.role ?? null;
  return { actorRole: roleOf(actorId), targetRole: roleOf(targetId) };
}

/** Checks the rule against the locked rows and applies the write in the same transaction. */
async function applyMemberChange(db: Db, ctx: TeamContext, targetId: string, change: { kind: "role"; newRole: unknown } | { kind: "remove" }): Promise<MemberChangeResult> {
  if (!canManageTeam(ctx.role)) return refuse("forbidden");
  if (!targetId) return refuse("not_found");
  return db.transaction(async (tx) => {
    const { actorRole, targetRole } = await lockPair(tx, ctx.workspace.id, ctx.user.id, targetId);
    if (!targetRole) return refuse("not_found");
    if (!actorRole) return refuse("forbidden");
    const denied = memberChangeDenied({ ...change, actorId: ctx.user.id, actorRole, targetId, targetRole });
    if (denied) return refuse(denied);
    const row = and(eq(workspaceMembers.workspaceId, ctx.workspace.id), eq(workspaceMembers.userId, targetId));
    if (change.kind === "remove") await tx.delete(workspaceMembers).where(row);
    else if (change.newRole !== targetRole) await tx.update(workspaceMembers).set({ role: change.newRole as WorkspaceRole }).where(row);
    return { ok: true, value: undefined };
  });
}

export const changeRole = (db: Db, ctx: TeamContext, targetId: string, newRole: unknown) => applyMemberChange(db, ctx, targetId, { kind: "role", newRole });

export const removeMember = (db: Db, ctx: TeamContext, targetId: string) => applyMemberChange(db, ctx, targetId, { kind: "remove" });

export async function renameWorkspace(db: Db, ctx: TeamContext, rawName: string): Promise<Result> {
  if (!canManageTeam(ctx.role)) return fail("Only owners and admins can change workspace settings.");
  const name = rawName.trim();
  if (!name || name.length > 80) return fail("Workspace name must be 1–80 characters.");
  await db.update(workspaces).set({ name }).where(eq(workspaces.id, ctx.workspace.id));
  return ok(undefined);
}

export type InvitePreview = { workspaceName: string; email: string; role: WorkspaceRole };

/** A token as createInvite makes them (base64url), bounded. */
const inviteToken = z.string().max(128).regex(/^[A-Za-z0-9_-]+$/);

/** What an invite link points at, if it is still valid; null for a malformed, oversized or unknown token. */
export async function previewInvite(db: Db, token: string): Promise<InvitePreview | null> {
  if (!inviteToken.safeParse(token).success) return null;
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
