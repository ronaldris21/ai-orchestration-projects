import "server-only";
// The workspace a person works in lives on the session row, which goes when the session ends (CLK-400). The browser
// remembers it per person, and login copies it into the new session once, if the person is still a member. Nothing
// else reads the cookie: getContext() keeps trusting the session row alone.
import { and, eq, exists, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { session, workspaceMembers } from "@/db/schema";
import { sessionCookiePrefix } from "@/lib/app-origin";
import { lastWorkspace, withLastWorkspace } from "@/lib/last-workspace";
import { usesSecureCookies } from "./auth";

const MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

/** One per environment, like the session cookie: ports share cookies. */
const cookieName = () => `${sessionCookiePrefix(process.env.APP_ENV)}.last_workspace`;

/** Only from a server action or route handler, which may write cookies. */
export async function rememberWorkspace(userId: string, workspaceId: string): Promise<void> {
  const jar = await cookies();
  const value = withLastWorkspace(jar.get(cookieName())?.value, userId, workspaceId);
  jar.set(cookieName(), value, { httpOnly: true, sameSite: "lax", path: "/", secure: usesSecureCookies(), maxAge: MAX_AGE_SECONDS });
}

/**
 * Makes the remembered workspace the new session's active one, in one statement that requires the membership. Never
 * throws: on a failure the first workspace opens, and the login stands.
 */
export async function openLastWorkspace(token: string, userId: string): Promise<void> {
  try {
    const workspaceId = lastWorkspace((await cookies()).get(cookieName())?.value, userId);
    if (!workspaceId) return;
    const membership = getDb()
      .select({ one: sql`1` })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.workspaceId, workspaceId)));
    const opened = await getDb()
      .update(session)
      .set({ activeWorkspaceId: workspaceId })
      .where(and(eq(session.token, token), eq(session.userId, userId), exists(membership)))
      .returning({ id: session.id });
    if (opened.length > 0) await rememberWorkspace(userId, workspaceId);
  } catch {
    return;
  }
}
