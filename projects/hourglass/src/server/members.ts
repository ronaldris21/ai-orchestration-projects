import "server-only";
// Team management: members, roles, workspace name (invites: ./invites). Every function takes the caller's context (from
// getContext(), i.e. the session) and only ever reads or writes rows of ctx.workspace.id.
import { and, asc, desc, eq, or, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { user, workspaceInvites, workspaceMembers, workspaces, type WorkspaceRole } from "@/db/schema";
import { EMAIL_MAX } from "@/lib/login-input";
import { changeSettings, lockMembers, SETTINGS_FORBIDDEN } from "./current-role";
import { pendingInvite, revokeInvitesFor, withSentInvites } from "./invites";
import { readPage, type Page } from "./paging";
import { nameContains } from "./search";
import { canManageTeam, MEMBER_CHANGE_MESSAGES, memberChangeDenied, type MemberChangeError } from "./roles";
import type { Db } from "./workspaces";

export type TeamContext = { user: { id: string }; workspace: { id: string }; role: WorkspaceRole };
export type Result<T = undefined> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });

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

/**
 * One page of members, searched by name or email. The viewer's own row comes first, so "Leave workspace" is never on a
 * later page; then the owner, admins and members (the order the role enum declares), each by when they joined.
 */
export async function pageMembers(db: Db, ctx: TeamContext, q: { search?: string; page: number }): Promise<Page<Member & { sentInvites: number }>> {
  const search = q.search?.trim();
  const found = search ? or(nameContains(user.name, search, EMAIL_MAX), nameContains(user.email, search, EMAIL_MAX)) : undefined;
  const where = and(eq(workspaceMembers.workspaceId, ctx.workspace.id), found);
  return readPage(db, q.page, {
    count: async (tx) => {
      const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(workspaceMembers).innerJoin(user, eq(user.id, workspaceMembers.userId)).where(where);
      return row!.n;
    },
    rows: async (tx, { limit, offset }) => {
      const rows = await tx
        .select({ userId: user.id, name: user.name, email: user.email, role: workspaceMembers.role })
        .from(workspaceMembers)
        .innerJoin(user, eq(user.id, workspaceMembers.userId))
        .where(where)
        .orderBy(desc(sql`${workspaceMembers.userId} = ${ctx.user.id}`), asc(workspaceMembers.role), asc(workspaceMembers.createdAt), asc(workspaceMembers.userId))
        .limit(limit)
        .offset(offset);
      return withSentInvites(tx, ctx, rows);
    },
  });
}

/** The numbers on the Team tabs, whatever is being searched. A member sees no invites. */
export async function countTeam(db: Db, ctx: TeamContext): Promise<{ members: number; invites: number }> {
  const [members, invites] = await Promise.all([
    db.$count(workspaceMembers, eq(workspaceMembers.workspaceId, ctx.workspace.id)),
    canManageTeam(ctx.role) ? db.$count(workspaceInvites, and(eq(workspaceInvites.workspaceId, ctx.workspace.id), pendingInvite())) : 0,
  ]);
  return { members, invites };
}

export type MemberChangeResult = { ok: true; value: undefined } | { ok: false; code: MemberChangeError; error: string };

const refuse = (code: MemberChangeError): MemberChangeResult => ({ ok: false, code, error: MEMBER_CHANGE_MESSAGES[code] });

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
