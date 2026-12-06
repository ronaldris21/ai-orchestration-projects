"use server";

import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth";
import { checkLogin, checkSignup } from "@/server/rate-limit";
import { clientIp, field, isTimeZone, safeNext } from "@/server/request";
import { registerAccount } from "@/server/signup";

export type FormState = { error?: string } | undefined;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Same message whether the email exists or not, and whether the password or the email was wrong. */
const BAD_LOGIN = "Invalid email or password.";

export async function signUp(_prev: FormState, form: FormData): Promise<FormState> {
  const name = field(form, "name").trim();
  const email = field(form, "email").trim().toLowerCase();
  const password = field(form, "password");
  const workspaceName = field(form, "workspace").trim();
  const tz = field(form, "timezone");
  const timezone = isTimeZone(tz) ? tz : "UTC";
  const invite = field(form, "invite");

  if (!name || name.length > 80) return { error: "Enter your name (up to 80 characters)." };
  if (!EMAIL.test(email) || email.length > 254) return { error: "Enter a valid email address." };
  if (password.length < 8 || password.length > 128) return { error: "Use a password of 8 to 128 characters." };
  if (!invite && (!workspaceName || workspaceName.length > 80)) return { error: "Name your workspace (up to 80 characters)." };
  if (!checkSignup(await clientIp()).ok) return { error: "Too many sign-ups from your network. Try again later." };

  const created = await registerAccount({ name, email, password, timezone, workspaceName: invite ? null : workspaceName });
  // Don't confirm whether the address already has an account.
  if (!created.ok) return { error: "We couldn't create an account with those details. If you already have one, log in instead." };
  // Someone joining through an invite link accepts it next; everyone else now owns their new workspace.
  if (invite) redirect(`/invite/${encodeURIComponent(invite)}`);
  redirect("/tracker");
}

export async function logIn(_prev: FormState, form: FormData): Promise<FormState> {
  const email = field(form, "email").trim().toLowerCase();
  const password = field(form, "password");
  const next = safeNext(field(form, "next"));
  if (!email || !password) return { error: BAD_LOGIN };

  const verdict = checkLogin(await clientIp(), email);
  if (!verdict.ok) {
    const minutes = Math.max(1, Math.ceil(verdict.retryAfter / 60));
    return { error: `Too many login attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` };
  }
  try {
    await getAuth().api.signInEmail({ body: { email, password }, headers: await headers() });
  } catch (err) {
    if (err instanceof APIError) return { error: BAD_LOGIN };
    throw err;
  }
  redirect(next);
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
