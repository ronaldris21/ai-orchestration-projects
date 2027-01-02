"use server";

// Server actions for signed-in users. Each one starts from getContext()/getSession(): the workspace and user come from
// the session, and the only client input used is the thing being changed (a name, an email, a target member id).
import { APIError } from "better-auth/api";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { HOME_HREF } from "@/config/home";
import { PRODUCT_PREFERENCE_FIELDS } from "@/config/preferences";
import { preferencesSchema } from "@/lib/format/preferences-schema";
import { PASSWORD_CHANGED_COOKIE, PASSWORD_CHANGED_PATH } from "@/lib/password-changed";
import { METHOD_OFF } from "@/lib/sign-in";
import { tooMany } from "@/lib/too-many-attempts";
import {
  acceptInviteForSession,
  createWorkspaceForSession,
  switchActiveWorkspace,
  updateMyProfile,
} from "@/server/account";
import { usesSecureCookies } from "@/server/auth";
import { getContext, getSession } from "@/server/context";
import { clientIp, field, isTimeZone, nameField } from "@/server/request";
import { changeMyPassword, logOutOtherDevices, type PasswordChangeError } from "@/server/sessions";
import {
  inviteToWorkspace,
  keepWorkspaceInvite,
  removeFromWorkspace,
  renameCurrentWorkspace,
  revokeWorkspaceInvite,
  setMemberRole,
} from "@/server/team";
import { restoreWorkspace, type RestoreWorkspaceResult } from "@/server/workspace-deletion";

export type ActionState = { error?: string; ok?: string; inviteToken?: string; joined?: true } | undefined;

export async function switchWorkspace(form: FormData): Promise<void> {
  const s = await getSession();
  if (!s) redirect("/login");
  await switchActiveWorkspace(s, field(form, "workspaceId"));
  revalidatePath("/", "layout");
  redirect(HOME_HREF);
}

/** The page leaves with a full load after this, as after deleting one. */
export async function restoreWorkspaceAction(form: FormData): Promise<RestoreWorkspaceResult> {
  const s = await getSession();
  if (!s) redirect("/login");
  return restoreWorkspace(s, field(form, "workspaceId"));
}

export async function createWorkspaceAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  const name = nameField(form, "name", "Name your workspace (up to 80 characters).");
  if (!name.ok) return { error: name.error };
  await createWorkspaceForSession(s, name.value);
  redirect(HOME_HREF);
}

export async function updateProfile(_prev: ActionState, form: FormData): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  const name = nameField(form, "name", "Enter your name (up to 80 characters).");
  const timezone = field(form, "timezone");
  if (!name.ok) return { error: name.error };
  if (!isTimeZone(timezone)) return { error: "Pick a valid time zone." };
  const prefs = preferencesSchema.safeParse({
    weekStart: field(form, "week_start"),
    dateFormat: field(form, "date_format"),
    timeFormat: field(form, "time_format"),
    ...Object.fromEntries(PRODUCT_PREFERENCE_FIELDS.map(({ key, name }) => [key, field(form, name)])),
  });
  if (!prefs.success) return { error: "Pick a valid option for each preference." };
  await updateMyProfile(s, { name: name.value, timezone, ...prefs.data });
  revalidatePath("/", "layout");
  return { ok: "Profile saved." };
}

const PASSWORD_ERRORS: Record<PasswordChangeError, string> = {
  "invalid-current": "Enter your current password.",
  "invalid-new": "Use a new password of 8 to 128 characters.",
  mismatch: "The new passwords don't match.",
  same: "Choose a new password that differs from your current one.",
  "wrong-current": "Your current password is incorrect.",
  "not-available": METHOD_OFF,
};

/** A session that ended mid-request (better-auth answers 401) goes to the login page; anything else is a real failure. */
function endedSession(err: unknown): never {
  if (err instanceof APIError && err.statusCode === 401) redirect("/login");
  throw err;
}

/** Not exported: sets the one-shot flash that /profile shows once. */
async function setPasswordChangedFlash(): Promise<void> {
  const secure = usesSecureCookies();
  (await cookies()).set(PASSWORD_CHANGED_COOKIE, "1", { httpOnly: true, sameSite: "lax", path: PASSWORD_CHANGED_PATH, maxAge: 60, secure });
}

/** Deletes the flash; PasswordForm calls it once it has shown the message. Needs no session: it only clears a display cookie. */
export async function clearPasswordChangedFlash(): Promise<void> {
  (await cookies()).delete({ name: PASSWORD_CHANGED_COOKIE, path: PASSWORD_CHANGED_PATH });
}

export async function changePasswordAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  const input = { currentPassword: field(form, "currentPassword"), newPassword: field(form, "newPassword"), confirmPassword: field(form, "confirmPassword") };
  const res = await changeMyPassword(s, input, { headers: await headers(), ip: await clientIp() });
  // The cookie was rotated: the re-render that follows an action still carries the old one, so start a new request.
  if (res.ok) {
    await setPasswordChangedFlash();
    redirect(PASSWORD_CHANGED_PATH);
  }
  if ("retryAfter" in res) return { error: tooMany("failed attempts", res.retryAfter) };
  if (res.error === "session-ended") redirect("/login");
  return { error: PASSWORD_ERRORS[res.error] };
}

export async function logOutOtherDevicesAction(): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  try {
    await logOutOtherDevices(await headers());
  } catch (err) {
    return endedSession(err);
  }
  return { ok: "Signed out of every other device." };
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
  const targetId = field(form, "userId");
  const res = await removeFromWorkspace(ctx, targetId);
  if (!res.ok) return { error: res.error };
  revalidatePath("/team");
  if (targetId === ctx.user.id) redirect(HOME_HREF);
  return { ok: "Member removed." };
}

export async function revokeInviteAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const res = await revokeWorkspaceInvite(ctx, field(form, "inviteId"));
  if (!res.ok && !("joined" in res)) return { error: res.error };
  // Also when the person has joined: the row on the page is out of date.
  revalidatePath("/team");
  return res.ok ? { ok: "Invite revoked." } : { error: res.error, joined: true };
}

export async function keepInviteAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const res = await keepWorkspaceInvite(ctx, field(form, "inviteId"));
  if (!res.ok) return { error: res.error };
  revalidatePath("/team");
  return { ok: "Invite kept." };
}

export async function renameWorkspaceAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getContext();
  const name = nameField(form, "name", "Workspace name must be 1–80 characters.");
  if (!name.ok) return { error: name.error };
  const res = await renameCurrentWorkspace(ctx, name.value);
  if (!res.ok) return { error: res.error };
  revalidatePath("/", "layout");
  return { ok: "Workspace name saved." };
}

export async function acceptInviteAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  const res = await acceptInviteForSession(s, field(form, "token"));
  if (!res.ok) return { error: res.error };
  redirect(HOME_HREF);
}
