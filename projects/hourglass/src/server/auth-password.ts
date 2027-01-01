import "server-only";
// Password change as our own better-auth endpoint. better-auth's changePassword updates the account by id only and
// commits each step by itself; here the new hash, the ended sessions and the caller's new session are one transaction,
// applied only if the stored hash is still the one that was verified. Any other code that changes a stored password
// goes through this file (tests/unit/password-writers.test.ts).
// Keep session.cookieCache and secondaryStorage off in auth.ts: either one lets an ended session live until its TTL.
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, sensitiveSessionMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { generateRandomString } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { account, session, user } from "@/db/schema";
import { PASSWORD_MAX } from "@/lib/login-input";

export const NEW_PASSWORD_MIN = 8;

/** "superseded": the stored password or the caller's session changed while this request ran, and nothing was written. */
export type ReplaceOutcome = "changed" | "wrong-current" | "superseded";

type Replacement = { userId: string; sessionId: string; accountId: string; verifiedHash: string; newHash: string; token: string; expiresAt: Date };

class Superseded extends Error {}

/**
 * Applies the change and returns the caller's new session, or null with nothing written when the hash or the session moved.
 * The user row lock comes first: every session insert takes a key share on that row through its foreign key, so a login
 * either commits before the delete below sees it, or waits for this commit and fails its own check (credential-stamp.ts).
 * These writes skip better-auth's databaseHooks.
 */
async function replacePasswordRow(r: Replacement): Promise<typeof session.$inferSelect | null> {
  const change = getDb().transaction(
    async (tx) => {
      await tx.select({ id: user.id }).from(user).where(eq(user.id, r.userId)).for("update");
      const updated = await tx
        .update(account)
        .set({ password: r.newHash })
        .where(and(eq(account.id, r.accountId), eq(account.password, r.verifiedHash)))
        .returning({ id: account.id });
      if (updated.length === 0) throw new Superseded();
      const ended = await tx.delete(session).where(eq(session.userId, r.userId)).returning();
      const own = ended.find((s) => s.id === r.sessionId);
      if (!own) throw new Superseded();
      const now = new Date();
      const [created] = await tx
        .insert(session)
        .values({ ...own, id: crypto.randomUUID(), token: r.token, expiresAt: r.expiresAt, createdAt: now, updatedAt: now })
        .returning();
      return created!;
    },
    { isolationLevel: "read committed" },
  );
  return change.catch((err: unknown) => {
    if (err instanceof Superseded) return null;
    throw err;
  });
}

const replacePassword = createAuthEndpoint.serverOnly(
  {
    method: "POST",
    use: [sensitiveSessionMiddleware],
    body: z.object({ currentPassword: z.string().min(1).max(PASSWORD_MAX), newPassword: z.string().min(NEW_PASSWORD_MIN).max(PASSWORD_MAX) }),
  },
  async (ctx): Promise<{ outcome: ReplaceOutcome }> => {
    const { password, internalAdapter, sessionConfig, session: caller } = ctx.context;
    const credential = await internalAdapter.findCredentialAccount(caller.user.id);
    if (!credential?.password) throw new APIError("BAD_REQUEST", { code: "CREDENTIAL_ACCOUNT_NOT_FOUND" });
    if (!(await password.verify({ hash: credential.password, password: ctx.body.currentPassword }))) return { outcome: "wrong-current" };
    const created = await replacePasswordRow({
      userId: caller.user.id,
      sessionId: caller.session.id,
      accountId: credential.id,
      verifiedHash: credential.password,
      newHash: await password.hash(ctx.body.newPassword),
      token: generateRandomString(32),
      expiresAt: new Date(Date.now() + sessionConfig.expiresIn * 1000),
    });
    if (!created) return { outcome: "superseded" };
    await setSessionCookie(ctx, { session: created, user: caller.user });
    return { outcome: "changed" };
  },
);

/** `verifiedHash`: what was stored when it was checked. An action that relies on the check makes sure it still is, in its own transaction. */
export type CheckedPassword = { outcome: "ok"; accountId: string; verifiedHash: string } | { outcome: "wrong" };

/** Asks the signed-in person for their password again. Writes nothing. */
const checkPassword = createAuthEndpoint.serverOnly(
  { method: "POST", use: [sensitiveSessionMiddleware], body: z.object({ password: z.string().min(1).max(PASSWORD_MAX) }) },
  async (ctx): Promise<CheckedPassword> => {
    const { password, internalAdapter, session: caller } = ctx.context;
    const credential = await internalAdapter.findCredentialAccount(caller.user.id);
    if (!credential?.password) throw new APIError("BAD_REQUEST", { code: "CREDENTIAL_ACCOUNT_NOT_FOUND" });
    const ok = await password.verify({ hash: credential.password, password: ctx.body.password });
    return ok ? { outcome: "ok", accountId: credential.id, verifiedHash: credential.password } : { outcome: "wrong" };
  },
);

/** Server-only endpoints: `api.replacePassword({ body, headers })` and `api.checkPassword({ body, headers })`. */
export const passwordChange = () => ({ id: "hourglass-password-change", endpoints: { replacePassword, checkPassword } }) satisfies BetterAuthPlugin;
