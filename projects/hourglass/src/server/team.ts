import "server-only";
// Team page operations for the caller's current workspace. Each takes the Context from getContext(); the rules and
// workspace scoping live in ./members.
import { getDb } from "@/db/client";
import type { Context } from "./context";
import { changeRole, createInvite, keepInvite, listInvites, listMembers, removeMember, renameWorkspace, revokeInvite } from "./members";

export async function getTeam(ctx: Context) {
  const db = getDb();
  const [members, invites] = await Promise.all([listMembers(db, ctx), listInvites(db, ctx)]);
  return { members, invites };
}

export const inviteToWorkspace = (ctx: Context, email: string, role: unknown) => createInvite(getDb(), ctx, email, role);
export const setMemberRole = (ctx: Context, userId: string, role: unknown) => changeRole(getDb(), ctx, userId, role);
export const removeFromWorkspace = (ctx: Context, userId: string) => removeMember(getDb(), ctx, userId);
export const revokeWorkspaceInvite = (ctx: Context, inviteId: string) => revokeInvite(getDb(), ctx, inviteId);
export const keepWorkspaceInvite = (ctx: Context, inviteId: string) => keepInvite(getDb(), ctx, inviteId);
export const renameCurrentWorkspace = (ctx: Context, name: string) => renameWorkspace(getDb(), ctx, name);
