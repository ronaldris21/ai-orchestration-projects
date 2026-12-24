import "server-only";
// Password change and "log out other devices". Both act only on the caller's own account, taken from the session.
import { APIError } from "better-auth/api";
import { and, eq, ne } from "drizzle-orm";
import { getDb } from "@/db/client";
import { session } from "@/db/schema";
import { PASSWORD_MAX } from "@/lib/login-input";
import { getAuth } from "./auth";
import type { Session } from "./context";
import { checkLogin, type LoginGuard } from "./rate-limit";

export type PasswordChangeInput = { currentPassword: string; newPassword: string; confirmPassword: string };
export type PasswordChangeError = "invalid-current" | "invalid-new" | "mismatch" | "same" | "wrong-current";
export type PasswordChangeResult = { ok: true } | { ok: false; error: PasswordChangeError } | { ok: false; retryAfter: number };
export type PasswordChangeDeps = { headers: Headers; ip: string | null; guard?: LoginGuard; now?: number };

const NEW_MIN = 8;

/** Shape checks that never reach a hash, so the limiter doesn't count them. */
function shapeError({ currentPassword, newPassword, confirmPassword }: PasswordChangeInput): PasswordChangeError | null {
  if (currentPassword.length === 0 || currentPassword.length > PASSWORD_MAX) return "invalid-current";
  if (newPassword.length < NEW_MIN || newPassword.length > PASSWORD_MAX) return "invalid-new";
  if (confirmPassword !== newPassword) return "mismatch";
  if (newPassword === currentPassword) return "same";
  return null;
}

/** Validates, limits through the login guard, changes the password and leaves exactly one session: a fresh one for the caller. */
export async function changeMyPassword(s: Session, input: PasswordChangeInput, deps: PasswordChangeDeps): Promise<PasswordChangeResult> {
  const error = shapeError(input);
  if (error) return { ok: false, error };
  const issued: { token: string | null } = { token: null };
  const attempt = async (): Promise<boolean> => {
    try {
      const res = await getAuth().api.changePassword({
        body: { currentPassword: input.currentPassword, newPassword: input.newPassword, revokeOtherSessions: true },
        headers: deps.headers,
      });
      issued.token = res.token;
      return true;
    } catch (err) {
      if (err instanceof APIError && err.body?.code === "INVALID_PASSWORD") return false;
      throw err;
    }
  };
  const outcome = await (deps.guard ?? checkLogin).run(deps.ip, s.user.email, attempt, deps.now);
  if ("retryAfter" in outcome) return { ok: false, retryAfter: outcome.retryAfter };
  if (!outcome.ok) return { ok: false, error: "wrong-current" };
  if (!issued.token) throw new Error("changePassword returned no session");
  await finishPasswordChange({ userId: s.user.id, keepToken: issued.token, activeWorkspaceId: s.activeWorkspaceId });
  return { ok: true };
}

/** Ends every session of the caller except the current one (better-auth revokeOtherSessions). */
export async function logOutOtherDevices(h: Headers): Promise<void> {
  await getAuth().api.revokeOtherSessions({ headers: h });
}

/**
 * One transaction: carries activeWorkspaceId onto `keepToken`'s row and deletes the user's other sessions. It runs after
 * the password update, so it removes a login that verified the old password only when that login's insert landed first;
 * a later insert is removed by the login's own credential-stamp check (src/server/credential-stamp.ts).
 * Returns how many sessions it deleted.
 */
export async function finishPasswordChange(args: { userId: string; keepToken: string; activeWorkspaceId: string | null }): Promise<number> {
  return getDb().transaction(async (tx) => {
    await tx
      .update(session)
      .set({ activeWorkspaceId: args.activeWorkspaceId })
      .where(and(eq(session.userId, args.userId), eq(session.token, args.keepToken)));
    const deleted = await tx
      .delete(session)
      .where(and(eq(session.userId, args.userId), ne(session.token, args.keepToken)))
      .returning({ id: session.id });
    return deleted.length;
  });
}
