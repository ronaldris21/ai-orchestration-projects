"use server";

import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isValidEmail, parseLoginInput, PASSWORD_MAX } from "@/lib/login-input";
import { getAuth } from "@/server/auth";
import { checkLogin, checkSignup } from "@/server/rate-limit";
import { clientIp, field, isTimeZone, safeNext } from "@/server/request";
import { registerAccount } from "@/server/signup";

export type FormState = { error?: string } | undefined;

/** Same message whether the email exists or not, and whether the password or the email was wrong. */
const BAD_LOGIN = "Invalid email or password.";

function tooMany(what: "failed attempts" | "sign-up attempts", retryAfter: number): string {
  const seconds = Math.max(1, retryAfter);
  if (seconds < 120) return `Too many ${what}. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
  return `Too many ${what}. Try again in ${Math.ceil(seconds / 60)} minutes.`;
}

export async function signUp(_prev: FormState, form: FormData): Promise<FormState> {
  const name = field(form, "name").trim();
  const email = field(form, "email").trim().toLowerCase();
  const password = field(form, "password");
  const workspaceName = field(form, "workspace").trim();
  const tz = field(form, "timezone");
  const timezone = isTimeZone(tz) ? tz : "UTC";
  const invite = field(form, "invite");

  if (!name || name.length > 80) return { error: "Enter your name (up to 80 characters)." };
  if (!isValidEmail(email)) return { error: "Enter a valid email address." };
  if (password.length < 8 || password.length > PASSWORD_MAX) return { error: "Use a password of 8 to 128 characters." };
  if (!invite && (!workspaceName || workspaceName.length > 80)) return { error: "Name your workspace (up to 80 characters)." };
  const verdict = checkSignup(email);
  if (!verdict.ok) return { error: tooMany("sign-up attempts", verdict.retryAfter) };

  const created = await registerAccount({ name, email, password, timezone, workspaceName: invite ? null : workspaceName });
  // Don't confirm whether the address already has an account.
  if (!created.ok) return { error: "We couldn't create an account with those details. If you already have one, log in instead." };
  // Someone joining through an invite link accepts it next; everyone else now owns their new workspace.
  if (invite) redirect(`/invite/${encodeURIComponent(invite)}`);
  redirect("/tracker");
}

export async function logIn(_prev: FormState, form: FormData): Promise<FormState> {
  const input = parseLoginInput(field(form, "email"), field(form, "password"));
  const next = safeNext(field(form, "next"));
  // Malformed or oversized input can't be a real account's credentials: it is refused before the limiter sees it.
  if (!input) return { error: BAD_LOGIN };
  const { email, password } = input;

  const outcome = await checkLogin.run(await clientIp(), email, () => credentialsAccepted(email, password));
  if (outcome.ok) redirect(next);
  return { error: "retryAfter" in outcome ? tooMany("failed attempts", outcome.retryAfter) : BAD_LOGIN };
}

/** True when better-auth signed the user in, false when it refused the credentials; anything else is a real failure. */
async function credentialsAccepted(email: string, password: string): Promise<boolean> {
  try {
    await getAuth().api.signInEmail({ body: { email, password }, headers: await headers() });
    return true;
  } catch (err) {
    if (err instanceof APIError) return false;
    throw err;
  }
}

export async function logOut(): Promise<void> {
  try {
    await getAuth().api.signOut({ headers: await headers() });
  } catch (err) {
    // No session (already logged out) is fine; anything else is a real failure.
    if (!(err instanceof APIError)) throw err;
  }
  redirect("/login");
}
