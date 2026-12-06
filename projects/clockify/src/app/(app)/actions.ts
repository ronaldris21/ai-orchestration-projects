"use server";

// Server actions for signed-in users. Each one starts from getContext()/getSession(): the workspace and user come from
// the session, and the only client input used is the thing being changed (a name, an email, a target member id).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  acceptInviteForSession,
  createWorkspaceForSession,
  switchActiveWorkspace,
  updateMyProfile,
} from "@/server/account";
import { getContext, getSession } from "@/server/context";
import { field, isTimeZone } from "@/server/request";
import {
  inviteToWorkspace,
  removeFromWorkspace,
  renameCurrentWorkspace,
  revokeWorkspaceInvite,
  setMemberRole,
} from "@/server/team";

export type ActionState = { error?: string; ok?: string; inviteToken?: string } | undefined;

export async function switchWorkspace(form: FormData): Promise<void> {
  const s = await getSession();
  if (!s) redirect("/login");
  await switchActiveWorkspace(s, field(form, "workspaceId"));
  revalidatePath("/", "layout");
  redirect("/tracker");
}

export async function createWorkspaceAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  const name = field(form, "name").trim();
  if (!name || name.length > 80) return { error: "Name your workspace (up to 80 characters)." };
  await createWorkspaceForSession(s, name);
  redirect("/tracker");
}

export async function updateProfile(_prev: ActionState, form: FormData): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  const name = field(form, "name").trim();
  const timezone = field(form, "timezone");
  if (!name || name.length > 80) return { error: "Enter your name (up to 80 characters)." };
  if (!isTimeZone(timezone)) return { error: "Pick a valid time zone." };
  await updateMyProfile(s, { name, timezone });
  revalidatePath("/", "layout");
  return { ok: "Profile saved." };
}

export async function inviteMember(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const res = await inviteToWorkspace(ctx, field(form, "email"), field(form, "role") || "member");
  if (!res.ok) return { error: res.error };
  revalidatePath("/team");
  return { ok: "Invite created. Share the link below.", inviteToken: res.value.token };
}

export async function changeMemberRole(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const res = await setMemberRole(ctx, field(form, "userId"), field(form, "role"));
  if (!res.ok) return { error: res.error };
  revalidatePath("/team");
  return { ok: "Role updated." };
}

export async function removeMemberAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const res = await removeFromWorkspace(ctx, field(form, "userId"));
  if (!res.ok) return { error: res.error };
  revalidatePath("/team");
  return { ok: "Member removed." };
}

export async function revokeInviteAction(form: FormData): Promise<void> {
  const ctx = await getContext();
  await revokeWorkspaceInvite(ctx, field(form, "inviteId"));
  revalidatePath("/team");
}

export async function renameWorkspaceAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const res = await renameCurrentWorkspace(ctx, field(form, "name"));
  if (!res.ok) return { error: res.error };
  revalidatePath("/", "layout");
  return { ok: "Workspace name saved." };
}

export async function acceptInviteAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  const res = await acceptInviteForSession(s, field(form, "token"));
  if (!res.ok) return { error: res.error };
  redirect("/tracker");
}
