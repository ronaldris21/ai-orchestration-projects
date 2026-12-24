import "server-only";
// Detects a password change that landed while a login was verifying the old password. See `credentialsAccepted` in src/app/(auth)/actions.ts.
import { and, eq, notExists, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { getDb } from "@/db/client";
import { account, session, user } from "@/db/schema";
import { getAuth } from "./auth";

/** `extract(epoch from account.updated_at)` as Postgres numeric text, so the comparison never goes through a JS Date's millisecond rounding. */
export type CredentialStamp = string | null;

/** The credential account better-auth keeps for a user: provider 'credential' and account_id = user id. */
const credentialOf = (userId: AnyPgColumn) => and(eq(account.userId, userId), eq(account.accountId, userId), eq(account.providerId, "credential"));

const epoch = sql<string>`extract(epoch from ${account.updatedAt})`;

/** Read before signInEmail. `email` is already trimmed and lowercased (parseLoginInput). Null when the email has no credential account. */
export async function credentialStamp(email: string): Promise<CredentialStamp> {
  const [row] = await getDb()
    .select({ stamp: sql<string>`${epoch}::text` })
    .from(user)
    .innerJoin(account, credentialOf(user.id))
    .where(eq(user.email, email))
    .limit(1);
  return row?.stamp ?? null;
}

/** Deletes the session with this token unless its user's credential account still has `stamp`; a null stamp always deletes. One statement. True when it deleted. */
export async function revokeIfCredentialChanged(token: string, stamp: CredentialStamp): Promise<boolean> {
  const stampMoved =
    stamp === null
      ? undefined
      : notExists(
          getDb()
            .select({ one: sql`1` })
            .from(account)
            .where(and(credentialOf(session.userId), sql`${epoch} = ${stamp}::numeric`)),
        );
  const deleted = await getDb().delete(session).where(and(eq(session.token, token), stampMoved)).returning({ id: session.id });
  return deleted.length > 0;
}

/** Best effort: removes a session this request just created when the check could not run. Never throws. */
export async function discardSession(token: string): Promise<void> {
  try {
    await getDb().delete(session).where(eq(session.token, token));
  } catch {
    return;
  }
}

/** better-auth's session cookie name for this environment (`hourglass-<APP_ENV>.session_token`, with the `__Secure-` prefix under https). */
export async function sessionCookieName(): Promise<string> {
  return (await getAuth().$context).authCookies.sessionToken.name;
}
