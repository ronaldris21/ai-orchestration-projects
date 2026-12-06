"use server";

// Server actions for signed-in users. Each one starts from getContext()/getSession(): the workspace and user come from
// the session, and the only client input used is the thing being changed (a name, an email, a target member id).
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { session as sessionTable, user } from "@/db/schema";
import { getContext, getSession } from "@/server/context";
import { acceptInvite, changeRole, createInvite, removeMember, renameWorkspace, revokeInvite } from "@/server/members";
import { field, isTimeZone } from "@/server/request";
import { createWorkspace, listMemberships } from "@/server/workspaces";

export type ActionState = { error?: string; ok?: string; inviteToken?: string } | undefined;

async function setActiveWorkspace(sessionId: string, userId: string, workspaceId: string) {
  await getDb()
    .update(sessionTable)
    .set({ activeWorkspaceId: workspaceId })
    .where(and(eq(sessionTable.id, sessionId), eq(sessionTable.userId, userId)));
}

export async function switchWorkspace(form: FormData): Promise<void> {
  const s = await getSession();
  if (!s) redirect("/login");
  const target = field(form, "workspaceId");
  const mine = await listMemberships(getDb(), s.user.id);
  if (mine.some((m) => m.workspace.id === target)) await setActiveWorkspace(s.sessionId, s.user.id, target);
  revalidatePath("/", "layout");
  redirect("/tracker");
}

export async function createWorkspaceAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  const name = field(form, "name").trim();
  if (!name || name.length > 80) return { error: "Name your workspace (up to 80 characters)." };
  const id = await createWorkspace(getDb(), s.user.id, name);
  await setActiveWorkspace(s.sessionId, s.user.id, id);
  redirect("/tracker");
}

export async function updateProfile(_prev: ActionState, form: FormData): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  const name = field(form, "name").trim();
  const timezone = field(form, "timezone");
  if (!name || name.length > 80) return { error: "Enter your name (up to 80 characters)." };
  if (!isTimeZone(timezone)) return { error: "Pick a valid time zone." };
  await getDb().update(user).set({ name, timezone }).where(eq(user.id, s.user.id));
  revalidatePath("/", "layout");
  return { ok: "Profile saved." };
}

export async function inviteMember(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const res = await createInvite(getDb(), ctx, field(form, "email"), field(form, "role") || "member");
  if (!res.ok) return { error: res.error };
  revalidatePath("/team");
  return { ok: "Invite created. Share the link below.", inviteToken: res.value.token };
}

export async function changeMemberRole(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const res = await changeRole(getDb(), ctx, field(form, "userId"), field(form, "role"));
  if (!res.ok) return { error: res.error };
  revalidatePath("/team");
  return { ok: "Role updated." };
}

export async function removeMemberAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const res = await removeMember(getDb(), ctx, field(form, "userId"));
  if (!res.ok) return { error: res.error };
  revalidatePath("/team");
  return { ok: "Member removed." };
}

export async function revokeInviteAction(form: FormData): Promise<void> {
  const ctx = await getContext();
  await revokeInvite(getDb(), ctx, field(form, "inviteId"));
  revalidatePath("/team");
}

export async function renameWorkspaceAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const res = await renameWorkspace(getDb(), ctx, field(form, "name"));
  if (!res.ok) return { error: res.error };
  revalidatePath("/", "layout");
  return { ok: "Workspace name saved." };
}

export async function acceptInviteAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  const res = await acceptInvite(getDb(), s.user, field(form, "token"));
  if (!res.ok) return { error: res.error };
  await setActiveWorkspace(s.sessionId, s.user.id, res.value.workspaceId);
  redirect("/tracker");
}
