import "server-only";
// Which accounts may open a session: not one that still has to prove its email address, and not a deleted one. Read
// from the row every time, never from a session.
import { APIError } from "better-auth/api";
import { and, eq, exists, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { session, user } from "@/db/schema";

/** False for an account that must confirm its address and hasn't, and for an id with no account. */
export async function mayOpenSession(userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ must: user.mustConfirmEmail, confirmed: user.emailVerified })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return row !== undefined && (!row.must || row.confirmed);
}

/**
 * Run on a session that was just made. An account can be deleted while its sign-in is on its way: the insert waits for
 * that and then goes through, because the row stays. Takes the session away again and refuses the sign-in.
 */
export async function refuseDeletedPerson(created: { id: string }): Promise<void> {
  const deletedPerson = getDb()
    .select({ one: sql`1` })
    .from(user)
    .where(and(eq(user.id, session.userId), isNotNull(user.deletedAt)));
  const ended = await getDb()
    .delete(session)
    .where(and(eq(session.id, created.id), exists(deletedPerson)))
    .returning({ id: session.id });
  if (ended.length > 0) throw new APIError("UNAUTHORIZED", { code: "ACCOUNT_DELETED" });
}
