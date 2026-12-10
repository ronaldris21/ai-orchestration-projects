import "server-only";
// Pre-session operations: they run before the visitor has a session (sign-up, the invite landing page), so there is
// no getContext() to take a caller from. Each is limited to exactly what that moment needs.
import { isAPIError } from "better-auth/api";
import { headers } from "next/headers";
import { getDb } from "@/db/client";
import { getAuth } from "./auth";
import { previewInvite, type InvitePreview } from "./members";
import { createWorkspace } from "./workspaces";

export type NewAccount = { name: string; email: string; password: string; timezone: string; workspaceName: string | null };

/**
 * Creates the account (better-auth sets the session cookie) and, unless the visitor is joining through an invite
 * (workspaceName null), their own workspace with them as owner. The new user's id never leaves this function, so no
 * caller can create a workspace for someone else.
 */
export async function registerAccount(input: NewAccount): Promise<{ ok: true } | { ok: false }> {
  let userId: string;
  try {
    const res = await getAuth().api.signUpEmail({
      body: { name: input.name, email: input.email, password: input.password, timezone: input.timezone },
      headers: await headers(),
    });
    userId = res.user.id;
  } catch (err) {
    if (isAPIError(err)) return { ok: false };
    throw err;
  }
  if (input.workspaceName) await createWorkspace(getDb(), userId, input.workspaceName);
  return { ok: true };
}

/** What a still-valid invite link points at (workspace name, invited email, role), or null. Needs only the token. */
export async function previewInviteByToken(token: string): Promise<InvitePreview | null> {
  return previewInvite(getDb(), token);
}

const INVITE_TOKEN = /^[A-Za-z0-9_-]{1,128}$/;

/** The address a still-valid (unexpired, unaccepted) invite is bound to, or null for a malformed, oversized or unknown token. */
export async function invitedEmailFor(token: string): Promise<string | null> {
  if (!INVITE_TOKEN.test(token)) return null;
  return (await previewInviteByToken(token))?.email ?? null;
}
