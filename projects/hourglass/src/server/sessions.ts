import "server-only";
// Password change and "log out other devices". Both act only on the caller's own account, taken from the session.
import { APIError } from "better-auth/api";
import { PASSWORD_MAX } from "@/lib/login-input";
import { getAuth } from "./auth";
import { NEW_PASSWORD_MIN, type ReplaceOutcome } from "./auth-password";
import type { Session } from "./context";
import { checkLogin, type LoginGuard } from "./rate-limit";
import { signIn } from "./sign-in-methods";

export type PasswordChangeInput = { currentPassword: string; newPassword: string; confirmPassword: string };
export type PasswordChangeError = "invalid-current" | "invalid-new" | "mismatch" | "same" | "wrong-current" | "not-available";
export type PasswordChangeResult = { ok: true } | { ok: false; error: PasswordChangeError | "session-ended" } | { ok: false; retryAfter: number };
export type PasswordChangeDeps = { headers: Headers; ip: string | null; guard?: LoginGuard; now?: number };

/** Shape checks that never reach a hash, so the limiter doesn't count them. */
function shapeError({ currentPassword, newPassword, confirmPassword }: PasswordChangeInput): PasswordChangeError | null {
  if (currentPassword.length === 0 || currentPassword.length > PASSWORD_MAX) return "invalid-current";
  if (newPassword.length < NEW_PASSWORD_MIN || newPassword.length > PASSWORD_MAX) return "invalid-new";
  if (confirmPassword !== newPassword) return "mismatch";
  if (newPassword === currentPassword) return "same";
  return null;
}

/** A 401 means the session ended before the current password was checked, so it is no failed attempt either. */
async function replacePassword({ currentPassword, newPassword }: PasswordChangeInput, headers: Headers): Promise<ReplaceOutcome> {
  try {
    return (await getAuth().api.replacePassword({ body: { currentPassword, newPassword }, headers })).outcome;
  } catch (err) {
    if (err instanceof APIError && err.statusCode === 401) return "superseded";
    throw err;
  }
}

/**
 * Validates, limits through the login guard, changes the password and leaves exactly one session: a fresh one for the caller.
 * "session-ended": the password or the caller's session changed meanwhile. Nothing was written, and only a wrong current password counts as a failed attempt.
 */
export async function changeMyPassword(s: Session, input: PasswordChangeInput, deps: PasswordChangeDeps): Promise<PasswordChangeResult> {
  if (!signIn().password.on) return { ok: false, error: "not-available" };
  const error = shapeError(input);
  if (error) return { ok: false, error };
  let superseded = false;
  const attempt = async (): Promise<boolean> => {
    const outcome = await replacePassword(input, deps.headers);
    superseded = outcome === "superseded";
    return outcome !== "wrong-current";
  };
  const verdict = await (deps.guard ?? checkLogin).run(deps.ip, s.user.email, attempt, deps.now);
  if ("retryAfter" in verdict) return { ok: false, retryAfter: verdict.retryAfter };
  if (!verdict.ok) return { ok: false, error: "wrong-current" };
  return superseded ? { ok: false, error: "session-ended" } : { ok: true };
}

/** Ends every session of the caller except the current one (better-auth revokeOtherSessions). */
export async function logOutOtherDevices(h: Headers): Promise<void> {
  await getAuth().api.revokeOtherSessions({ headers: h });
}
