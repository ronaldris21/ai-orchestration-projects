import "server-only";
// Team management: members, roles, invites, workspace name. Every function takes the caller's context (from
// getContext(), i.e. the session) and only ever reads or writes rows of ctx.workspace.id.
import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, gte, inArray, isNull, notExists, sql } from "drizzle-orm";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";
import { z } from "zod";
import { user, workspaceInvites, workspaceMembers, workspaces, type WorkspaceRole } from "@/db/schema";
import { changeSettings, lockMembers, SETTINGS_FORBIDDEN } from "./current-role";
import type { Tx } from "./entry-refs";
import { canManageTeam, isAssignableRole, mayInvite, MEMBER_CHANGE_MESSAGES, memberChangeDenied, type MemberChangeError } from "./roles";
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

const otherInvite = alias(workspaceInvites, "other_invite");

/**
 * Not accepted, not expired, and not overtaken: no invite for the same workspace and address was accepted at or after the
 * time this one was made. The list, the preview, Keep and accept all mean this by "pending". Whether the sender may still
 * invite is a separate question (`mayInvite`): such an invite stays listed, so that it can be kept.
 */
const pendingInvite = () =>
  and(
    isNull(workspaceInvites.acceptedAt),
    gt(workspaceInvites.expiresAt, new Date()),
    notExists(
      new QueryBuilder()
        .select()
        .from(otherInvite)
        .where(and(eq(otherInvite.workspaceId, workspaceInvites.workspaceId), eq(otherInvite.email, workspaceInvites.email), gte(otherInvite.acceptedAt, workspaceInvites.createdAt))),
    ),
  );

/** The sender's membership of the invite's workspace, as it is now. */
const senderMembership = and(eq(workspaceMembers.workspaceId, workspaceInvites.workspaceId), eq(workspaceMembers.userId, workspaceInvites.invitedBy));

export type PendingInvite = { id: string; email: string; role: WorkspaceRole; token: string; expiresAt: Date; senderId: string | null; senderName: string | null; valid: boolean };

/** Pending invites of the caller's workspace, the ones that stopped being valid included. Managers only (the token is a secret). */
export async function listInvites(db: Db, ctx: TeamContext): Promise<PendingInvite[]> {
  if (!canManageTeam(ctx.role)) return [];
  const rows = await db
    .select({
      id: workspaceInvites.id,
      email: workspaceInvites.email,
      role: workspaceInvites.role,
      token: workspaceInvites.token,
      expiresAt: workspaceInvites.expiresAt,
      senderId: workspaceInvites.invitedBy,
      senderName: user.name,
      senderRole: workspaceMembers.role,
    })
    .from(workspaceInvites)
    .leftJoin(user, eq(user.id, workspaceInvites.invitedBy))
    .leftJoin(workspaceMembers, senderMembership)
    .where(and(eq(workspaceInvites.workspaceId, ctx.workspace.id), pendingInvite()))
    .orderBy(asc(workspaceInvites.createdAt));
  return rows.map(({ senderRole, ...invite }) => ({ ...invite, valid: mayInvite(senderRole, invite.role) }));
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

/** Makes the caller the sender of a pending invite, so that its link works again. Nothing else about it changes. */
export async function keepInvite(db: Db, ctx: TeamContext, inviteId: string): Promise<Result> {
  const notFound = fail("Invite not found.");
  if (!UUID.test(inviteId)) return notFound;
  return db.transaction(async (tx) => {
    const role = (await lockMembers(tx, ctx.workspace.id, [ctx.user.id], "share")).get(ctx.user.id);
    const [invite] = await tx
      .select({ role: workspaceInvites.role })
      .from(workspaceInvites)
      .where(and(eq(workspaceInvites.id, inviteId), eq(workspaceInvites.workspaceId, ctx.workspace.id), pendingInvite()))
      .for("update");
    if (!invite || !mayInvite(role, invite.role)) return notFound;
    await tx.update(workspaceInvites).set({ invitedBy: ctx.user.id }).where(eq(workspaceInvites.id, inviteId));
    return ok(undefined);
  });
}

export type MemberChangeResult = { ok: true; value: undefined } | { ok: false; code: MemberChangeError; error: string };

const refuse = (code: MemberChangeError): MemberChangeResult => ({ ok: false, code, error: MEMBER_CHANGE_MESSAGES[code] });

/**
 * Revokes the invites for a person's address as they are removed or leave. Locked in id order first, as accepting does,
 * so the two queue instead of deadlocking.
 */
async function revokeInvitesFor(tx: Tx, workspaceId: string, userId: string): Promise<void> {
  const address = sql`(select lower(${user.email}) from ${user} where ${user.id} = ${userId})`;
  const rows = await tx
    .select({ id: workspaceInvites.id })
    .from(workspaceInvites)
    .where(and(eq(workspaceInvites.workspaceId, workspaceId), isNull(workspaceInvites.acceptedAt), eq(workspaceInvites.email, address)))
    .orderBy(asc(workspaceInvites.id))
    .for("update");
  await tx.delete(workspaceInvites).where(inArray(workspaceInvites.id, rows.map((r) => r.id)));
}

/** Checks the rule against the locked rows and applies the write in the same transaction. */
async function applyMemberChange(db: Db, ctx: TeamContext, targetId: string, change: { kind: "role"; newRole: unknown } | { kind: "remove" }): Promise<MemberChangeResult> {
  if (!canManageTeam(ctx.role)) return refuse("forbidden");
  if (!targetId) return refuse("not_found");
  return db.transaction(async (tx) => {
    const roles = await lockMembers(tx, ctx.workspace.id, [ctx.user.id, targetId], "update");
    const [actorRole, targetRole] = [roles.get(ctx.user.id), roles.get(targetId)];
    if (!targetRole) return refuse("not_found");
    if (!actorRole) return refuse("forbidden");
    const denied = memberChangeDenied({ ...change, actorId: ctx.user.id, actorRole, targetId, targetRole });
    if (denied) return refuse(denied);
    const row = and(eq(workspaceMembers.workspaceId, ctx.workspace.id), eq(workspaceMembers.userId, targetId));
    if (change.kind === "remove") {
      // Before the membership: an accept holding one of these invites may be about to write that row.
      await revokeInvitesFor(tx, ctx.workspace.id, targetId);
      await tx.delete(workspaceMembers).where(row);
    } else if (change.newRole !== targetRole) await tx.update(workspaceMembers).set({ role: change.newRole as WorkspaceRole }).where(row);
    return { ok: true, value: undefined };
  });
}

export const changeRole = (db: Db, ctx: TeamContext, targetId: string, newRole: unknown) => applyMemberChange(db, ctx, targetId, { kind: "role", newRole });

export const removeMember = (db: Db, ctx: TeamContext, targetId: string) => applyMemberChange(db, ctx, targetId, { kind: "remove" });

export async function renameWorkspace(db: Db, ctx: TeamContext, rawName: string): Promise<Result> {
  const renamed = await changeSettings<Result>(db, ctx, async (tx) => {
    const name = rawName.trim();
    if (!name || name.length > 80) return fail("Workspace name must be 1–80 characters.");
    await tx.update(workspaces).set({ name }).where(eq(workspaces.id, ctx.workspace.id));
    return ok(undefined);
  });
  return renamed ?? fail(SETTINGS_FORBIDDEN);
}

export type InvitePreview = { workspaceName: string; email: string; role: WorkspaceRole };

const inviteToken = z.string().max(128).regex(/^[A-Za-z0-9_-]+$/);

/** What an invite link points at, if it is still valid; null for a malformed, oversized or unknown token. */
export async function previewInvite(db: Db, token: string): Promise<InvitePreview | null> {
  if (!inviteToken.safeParse(token).success) return null;
  const [row] = await db
    .select({ workspaceName: workspaces.name, email: workspaceInvites.email, role: workspaceInvites.role, senderRole: workspaceMembers.role })
    .from(workspaceInvites)
    .innerJoin(workspaces, eq(workspaces.id, workspaceInvites.workspaceId))
    .leftJoin(workspaceMembers, senderMembership)
    .where(and(eq(workspaceInvites.token, token), pendingInvite()))
    .limit(1);
  if (!row || !mayInvite(row.senderRole, row.role)) return null;
  return { workspaceName: row.workspaceName, email: row.email, role: row.role };
}

const INVITE_UNAVAILABLE = "This invite link is invalid or has expired. Ask your workspace admin for a new one.";

/**
 * Joins the signed-in user to the invite's workspace. The invite must be addressed to their email, and its sender must
 * still be able to give its role. Joining spends every pending invite for that address in the workspace.
 */
export async function acceptInvite(db: Db, me: { id: string; email: string }, token: string): Promise<Result<{ workspaceId: string }>> {
  return db.transaction(async (tx) => {
    const [inv] = await tx
      .select({ workspaceId: workspaceInvites.workspaceId, email: workspaceInvites.email, role: workspaceInvites.role, senderId: workspaceInvites.invitedBy })
      .from(workspaceInvites)
      .where(and(eq(workspaceInvites.token, token), pendingInvite()))
      .limit(1);
    if (!inv) return fail(INVITE_UNAVAILABLE);
    if (inv.email !== me.email.trim().toLowerCase()) return fail(`This invite was sent to a different email address. Log in as that address to accept it.`);
    // An unknown sender (a deleted account) may invite nobody.
    if (!inv.senderId) return fail(INVITE_UNAVAILABLE);
    // Membership rows before invite rows, the order every change to both takes.
    const roles = await lockMembers(tx, inv.workspaceId, [inv.senderId, me.id], "share");
    if (!mayInvite(roles.get(inv.senderId), inv.role)) return fail(INVITE_UNAVAILABLE);
    const pending = await tx
      .select({ id: workspaceInvites.id, token: workspaceInvites.token, senderId: workspaceInvites.invitedBy })
      .from(workspaceInvites)
      .where(and(eq(workspaceInvites.workspaceId, inv.workspaceId), eq(workspaceInvites.email, inv.email), pendingInvite()))
      .orderBy(asc(workspaceInvites.id))
      .for("update");
    // Revoked, used or taken over by another sender since the first read.
    if (!pending.some((p) => p.token === token && p.senderId === inv.senderId)) return fail(INVITE_UNAVAILABLE);
    await tx.insert(workspaceMembers).values({ workspaceId: inv.workspaceId, userId: me.id, role: inv.role }).onConflictDoNothing();
    // The database's clock, read now: `created_at` is compared with this, and the transaction may have waited.
    await tx.update(workspaceInvites).set({ acceptedAt: sql`clock_timestamp()` }).where(inArray(workspaceInvites.id, pending.map((p) => p.id)));
    return ok({ workspaceId: inv.workspaceId });
  });
}
