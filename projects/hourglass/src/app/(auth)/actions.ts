"use server";

import { isAPIError } from "better-auth/api";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { HOME_HREF } from "@/config/home";
import { isValidEmail, parseLoginInput, PASSWORD_MAX } from "@/lib/login-input";
import { METHOD_OFF } from "@/lib/sign-in";
import { tooMany } from "@/lib/too-many-attempts";
import { getAuth } from "@/server/auth";
import { credentialStamp, discardSession, revokeIfCredentialChanged, sessionCookieName } from "@/server/credential-stamp";
import { openLastWorkspace } from "@/server/last-workspace";
import { checkLogin, checkSignup } from "@/server/rate-limit";
import { clientIp, field, isTimeZone, nameField, safeNext } from "@/server/request";
import { signIn } from "@/server/sign-in-methods";
import { invitedEmailFor, registerAccount } from "@/server/signup";

export type FormState = { error?: string } | undefined;

/** Same message whether the email exists or not, and whether the password or the email was wrong. */
const BAD_LOGIN = "Invalid email or password.";

export async function signUp(_prev: FormState, form: FormData): Promise<FormState> {
  if (!signIn().password.on) return { error: METHOD_OFF };
  const name = nameField(form, "name", "Enter your name (up to 80 characters).");
  const email = field(form, "email").trim().toLowerCase();
  const password = field(form, "password");
  const workspace = nameField(form, "workspace", "Name your workspace (up to 80 characters).");
  const tz = field(form, "timezone");
  const timezone = isTimeZone(tz) ? tz : "UTC";
  const invite = field(form, "invite");

  if (!name.ok) return { error: name.error };
  if (!isValidEmail(email)) return { error: "Enter a valid email address." };
  if (password.length < 8 || password.length > PASSWORD_MAX) return { error: "Use a password of 8 to 128 characters." };
  if (!invite && !workspace.ok) return { error: workspace.error };
  const verdict = checkSignup(email, Date.now(), await invitedEmailFor(invite));
  if (!verdict.ok) return { error: tooMany("sign-up attempts", verdict.retryAfter) };

  const workspaceName = !invite && workspace.ok ? workspace.value : null;
  const created = await registerAccount({ name: name.value, email, password, timezone, workspaceName });
  // Don't confirm whether the address already has an account.
  if (!created.ok) return { error: "We couldn't create an account with those details. If you already have one, log in instead." };
  // Someone joining through an invite link accepts it next; everyone else now owns their new workspace.
  if (invite) redirect(`/invite/${encodeURIComponent(invite)}`);
  redirect(HOME_HREF);
}

export async function logIn(_prev: FormState, form: FormData): Promise<FormState> {
  if (!signIn().password.on) return { error: METHOD_OFF };
  const input = parseLoginInput(field(form, "email"), field(form, "password"));
  const next = safeNext(field(form, "next"));
  // Malformed or oversized input can't be a real account's credentials: it is refused before the limiter sees it.
  if (!input) return { error: BAD_LOGIN };
  const { email, password } = input;

  const outcome = await checkLogin.run(await clientIp(), email, () => credentialsAccepted(email, password));
  if (outcome.ok) redirect(next);
  return { error: "retryAfter" in outcome ? tooMany("failed attempts", outcome.retryAfter) : BAD_LOGIN };
}

/**
 * True when better-auth signed the user in, false when it refused the credentials; anything else is a real failure.
 * A password change that committed while the login was verifying revokes the new session and counts as a refusal.
 * A session that stands opens the workspace the person last used.
 */
async function credentialsAccepted(email: string, password: string): Promise<boolean> {
  const stamp = await credentialStamp(email);
  let token: string;
  let userId: string;
  try {
    ({ token, user: { id: userId } } = await getAuth().api.signInEmail({ body: { email, password }, headers: await headers() }));
  } catch (err) {
    if (isAPIError(err)) return false;
    throw err;
  }
  let revoked: boolean;
  try {
    revoked = await revokeIfCredentialChanged(token, stamp);
  } catch (err) {
    await discardSession(token);
    await clearSessionCookie().catch(() => undefined);
    throw err;
  }
  if (revoked) await clearSessionCookie();
  else await openLastWorkspace(token, userId);
  return !revoked;
}

async function clearSessionCookie(): Promise<void> {
  const name = await sessionCookieName();
  (await cookies()).delete({ name, path: "/", secure: name.startsWith("__Secure-") });
}

export async function logOut(): Promise<void> {
  try {
    await getAuth().api.signOut({ headers: await headers() });
  } catch (err) {
    // No session (already logged out) is fine; anything else is a real failure.
    if (!isAPIError(err)) throw err;
  }
  redirect("/login");
}
