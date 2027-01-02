import "server-only";
// A forgotten password: a link by email, and a new password in exchange for it. Needs the password method and a way to
// send email; without either it says so and does nothing. Tests: tests/integration/password-reset.test.ts.
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { user } from "@/db/schema";
import { appBaseUrl } from "@/lib/app-origin";
import { PASSWORD_MAX } from "@/lib/login-input";
import { resetPasswordEmail } from "./account-emails";
import { getAuth } from "./auth";
import { NEW_PASSWORD_MIN } from "./auth-password";
import { isLinkToken, issueLink, LINK_TTL_MS } from "./links";
import { mailer } from "./mailer";
import { checkLinkRequest } from "./rate-limit";
import { isReservedTestEmail } from "./reserved-email";
import { signIn } from "./sign-in-methods";
import { ANSWER_FLOOR_MS, noEarlierThan } from "./steady-answer";
import { holdAccount } from "./workspaces";

/** The page that takes the new password. */
const PAGE = "/reset-password";

export type ResetRequest = { ok: true } | { ok: false; reason: "off" } | { ok: false; retryAfter: number };

/** Sends the link if the address has an account. A message over the limit is left out without a word. */
async function sendLink(email: string): Promise<void> {
  const mail = mailer();
  // Nobody reads an address under .test, and a provider counts a message it can't deliver against us.
  if (mail.transport === "http" && isReservedTestEmail(email)) return;
  const [person] = await getDb().select({ id: user.id }).from(user).where(eq(user.email, email)).limit(1);
  if (!person) return;
  await getDb().transaction(async (tx) => {
    if (!(await holdAccount(tx, person.id))) return;
    const { token } = await issueLink(tx, "reset-password", person.id);
    const url = new URL(PAGE, appBaseUrl(process.env)!);
    url.searchParams.set("token", token);
    const expiresAt = new Date(Date.now() + LINK_TTL_MS["reset-password"]);
    await mail.queue(tx, { kind: "reset-password", to: email, content: resetPasswordEmail(url.href), expiresAt });
  });
}

/**
 * The same answer, no sooner, whether the address has an account or not: what is refused is decided before anything is
 * looked up. `email` must already pass isValidEmail.
 */
export async function requestPasswordReset(email: string, ip: string | null): Promise<ResetRequest> {
  if (!signIn().password.on || mailer().transport === "off") return { ok: false, reason: "off" };
  const address = email.trim().toLowerCase();
  const verdict = checkLinkRequest("reset-password", address, ip);
  if (!verdict.ok) return verdict;
  await noEarlierThan(ANSWER_FLOOR_MS, () => sendLink(address));
  return { ok: true };
}

export type ResetOutcome = "changed" | "link-gone" | "invalid-new" | "not-available";

/** Sets the password and ends every session and every link of the person. Anything but "changed" changed nothing. */
export async function resetPasswordWithLink(token: string, newPassword: string): Promise<ResetOutcome> {
  if (!signIn().password.on) return "not-available";
  if (newPassword.length < NEW_PASSWORD_MIN || newPassword.length > PASSWORD_MAX) return "invalid-new";
  if (!isLinkToken(token)) return "link-gone";
  return (await getAuth().api.replaceForgottenPassword({ body: { token, newPassword } })).outcome;
}
