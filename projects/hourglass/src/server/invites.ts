import "server-only";
// Invites: create, list, revoke, keep, preview and accept. The functions that take the caller's context only read or
// write rows of ctx.workspace.id. The two that go by a link's token take the workspace from that invite. The team's
// other changes are in ./members, which this file imports for types only.
import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, notExists, sql } from "drizzle-orm";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Executor, Tx } from "@/db/client";
import { user, workspaceInvites, workspaceMembers, workspaces, type WorkspaceRole } from "@/db/schema";
import { EMAIL_MAX } from "@/lib/login-input";
import { lockMembers } from "./current-role";
import type { Member, Result, TeamContext } from "./members";
import { PAGE_SIZE, readPage, type Page } from "./paging";
import { refuseReservedEmail } from "./reserved-email";
import { canManageTeam, isAssignableRole, mayInvite } from "./roles";
import { nameContains } from "./search";
import { holdAccount, UUID, type Db, liveWorkspace } from "./workspaces";

const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const otherInvite = alias(workspaceInvites, "other_invite");

/**
 * Not accepted, not expired, and not overtaken: no invite for the same workspace and address was accepted at or after the
 * time this one was made. The list, the preview, Keep and accept all mean this by "pending". Whether the sender may still
 * invite is a separate question (`mayInvite`): such an invite stays listed, so that it can be kept.
 */
export const pendingInvite = () =>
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

const selectInvites = (db: Executor) =>
  db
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
    .leftJoin(workspaceMembers, senderMembership);

const toPending = ({ senderRole, ...invite }: Awaited<ReturnType<typeof selectInvites>>[number]): PendingInvite => ({
  ...invite,
  valid: mayInvite(senderRole, invite.role),
});

/** Pending invites of the caller's workspace, the ones that stopped being valid included. Managers only (the token is a secret). */
export async function listInvites(db: Db, ctx: TeamContext): Promise<PendingInvite[]> {
  if (!canManageTeam(ctx.role)) return [];
  const rows = await selectInvites(db)
    .where(and(eq(workspaceInvites.workspaceId, ctx.workspace.id), pendingInvite()))
    .orderBy(asc(workspaceInvites.createdAt));
  return rows.map(toPending);
}

/** One page of the pending invites, searched by email. */
export async function pageInvites(db: Db, ctx: TeamContext, q: { search?: string; page: number }): Promise<Page<PendingInvite>> {
  // Before any query: a token is a secret, and a member gets no row and no count.
  if (!canManageTeam(ctx.role)) return { rows: [], count: 0, page: 1, pageCount: 1, pageSize: PAGE_SIZE };
  const search = q.search?.trim();
  const found = search ? nameContains(workspaceInvites.email, search, EMAIL_MAX) : undefined;
  const where = and(eq(workspaceInvites.workspaceId, ctx.workspace.id), pendingInvite(), found);
  return readPage(db, q.page, {
    count: (tx) => tx.$count(workspaceInvites, where),
    rows: async (tx, { limit, offset }) => {
      const rows = await selectInvites(tx).where(where).orderBy(asc(workspaceInvites.createdAt), asc(workspaceInvites.id)).limit(limit).offset(offset);
      return rows.map(toPending);
    },
  });
}

/** Each member with the number of still-valid pending invites they sent: 0 for a viewer who can't manage the team. */
export async function withSentInvites(tx: Tx, ctx: TeamContext, members: Member[]): Promise<(Member & { sentInvites: number })[]> {
  const sent = canManageTeam(ctx.role)
    ? await tx
        .select({ senderId: workspaceInvites.invitedBy, role: workspaceInvites.role, n: sql<number>`count(*)::int` })
        .from(workspaceInvites)
        .where(and(eq(workspaceInvites.workspaceId, ctx.workspace.id), inArray(workspaceInvites.invitedBy, members.map((m) => m.userId)), pendingInvite()))
        .groupBy(workspaceInvites.invitedBy, workspaceInvites.role)
    : [];
  return members.map((member) => ({
    ...member,
    sentInvites: sent.filter((s) => s.senderId === member.userId && mayInvite(member.role, s.role)).reduce((total, s) => total + s.n, 0),
  }));
}

export async function createInvite(db: Db, ctx: TeamContext, rawEmail: string, role: unknown): Promise<Result<{ token: string }>> {
  if (!canManageTeam(ctx.role)) return fail("Only owners and admins can invite people.");
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > EMAIL_MAX || refuseReservedEmail(email)) return fail("Enter a valid email address.");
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

/** An accepted invite stays: it marks the address's older invites as spent. The answer then says the person joined. */
export async function revokeInvite(db: Db, ctx: TeamContext, inviteId: string): Promise<Result | { ok: false; joined: true; error: string }> {
  if (!canManageTeam(ctx.role)) return fail("Only owners and admins can revoke invites.");
  if (!UUID.test(inviteId)) return fail("Invite not found.");
  const own = and(eq(workspaceInvites.id, inviteId), eq(workspaceInvites.workspaceId, ctx.workspace.id));
  // The guard is part of the DELETE, which waits for an accept that holds the row and then looks at it again.
  const revoked = await db.delete(workspaceInvites).where(and(own, isNull(workspaceInvites.acceptedAt))).returning({ id: workspaceInvites.id });
  if (revoked.length > 0) return ok(undefined);
  // Only words the answer. A statement of its own, so that it sees the accept the DELETE waited for.
  const [used] = await db.select({ email: workspaceInvites.email }).from(workspaceInvites).where(and(own, isNotNull(workspaceInvites.acceptedAt)));
  if (!used) return ok(undefined);
  return { ok: false, joined: true, error: `${used.email} has already joined this workspace, so there is no invite to revoke. To take away their access, remove them under Members.` };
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

/**
 * Revokes the invites for a person's address as they are removed or leave. Locked in id order first, as accepting does,
 * so the two queue instead of deadlocking.
 */
export async function revokeInvitesFor(tx: Tx, workspaceId: string, userId: string): Promise<void> {
  const address = sql`(select lower(${user.email}) from ${user} where ${user.id} = ${userId})`;
  const rows = await tx
    .select({ id: workspaceInvites.id })
    .from(workspaceInvites)
    .where(and(eq(workspaceInvites.workspaceId, workspaceId), isNull(workspaceInvites.acceptedAt), eq(workspaceInvites.email, address)))
    .orderBy(asc(workspaceInvites.id))
    .for("update");
  await tx.delete(workspaceInvites).where(inArray(workspaceInvites.id, rows.map((r) => r.id)));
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
    .where(and(eq(workspaceInvites.token, token), pendingInvite(), liveWorkspace()))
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
      .innerJoin(workspaces, and(eq(workspaces.id, workspaceInvites.workspaceId), liveWorkspace()))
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
    if (!(await holdAccount(tx, me.id))) return fail(INVITE_UNAVAILABLE);
    await tx.insert(workspaceMembers).values({ workspaceId: inv.workspaceId, userId: me.id, role: inv.role }).onConflictDoNothing();
    // The database's clock, read now: `created_at` is compared with this, and the transaction may have waited.
    await tx.update(workspaceInvites).set({ acceptedAt: sql`clock_timestamp()` }).where(inArray(workspaceInvites.id, pending.map((p) => p.id)));
    return ok({ workspaceId: inv.workspaceId });
  });
}
