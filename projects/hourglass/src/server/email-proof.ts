import "server-only";
// Which accounts have to prove their email address. Read from the row every time, never from a session.
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { user } from "@/db/schema";

/** False for an account that must confirm its address and hasn't, and for an id with no account. */
export async function mayOpenSession(userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ must: user.mustConfirmEmail, confirmed: user.emailVerified })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return row !== undefined && (!row.must || row.confirmed);
}
