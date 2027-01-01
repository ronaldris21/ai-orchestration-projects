import "server-only";
// The only way server code learns who is calling and in which workspace. Everything comes from the session cookie,
// validated by better-auth against the session table; nothing is read from client input (form fields, query, body).
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/db/client";
import type { WorkspaceRole } from "@/db/schema";
import { parsePreferences, type Preferences } from "@/lib/format";
import { renewInMs } from "@/lib/session-renewal";
import { getAuth } from "./auth";
import { resolveMembership } from "./workspaces";

export type Session = { user: SessionUser; sessionId: string; activeWorkspaceId: string | null };
export type SessionUser = { id: string; name: string; email: string; timezone: string; prefs: Preferences };
export type Context = {
  user: SessionUser;
  workspace: { id: string; name: string };
  role: WorkspaceRole;
  sessionId: string;
};

/** What the session cookie stands for, read from the database once per request. Never renews it (`deferSessionRefresh`). */
const readSession = cache(async () => getAuth().api.getSession({ headers: await headers() }));

/** The signed-in user and session id, or null. Cached per request. */
export const getSession = cache(async (): Promise<Session | null> => {
  const result = await readSession();
  if (!result) return null;
  const u = result.user as typeof result.user & { timezone?: string | null };
  const s = result.session as typeof result.session & { activeWorkspaceId?: string | null };
  return {
    user: { id: u.id, name: u.name, email: u.email, timezone: u.timezone ?? "UTC", prefs: parsePreferences(u) },
    sessionId: s.id,
    activeWorkspaceId: s.activeWorkspaceId ?? null,
  };
});

/** When a session that ends at `expiresAt` is next due for renewal, by the lifetimes in auth.ts. */
export async function sessionRenewal(expiresAt: Date): Promise<{ renewInMs: number }> {
  const { sessionConfig } = await getAuth().$context;
  return { renewInMs: renewInMs(expiresAt, sessionConfig, new Date()) };
}

/** The same for the caller's session, or null without one. Costs no query on a page that called getSession(). */
export async function getSessionRenewal(): Promise<{ renewInMs: number } | null> {
  const result = await readSession();
  return result && sessionRenewal(result.session.expiresAt);
}

/** Like getContext() but returns null instead of redirecting. */
export const getOptionalContext = cache(async (): Promise<Context | null> => {
  const session = await getSession();
  if (!session) return null;
  const membership = await resolveMembership(getDb(), session.user.id, session.activeWorkspaceId);
  if (!membership) return null;
  return { user: session.user, workspace: membership.workspace, role: membership.role, sessionId: session.sessionId };
});

/**
 * `{ user, workspace, role }` for the current request. Redirects to /login without a session, and to /welcome when
 * the user belongs to no workspace. Call it at the top of every page, server action and route handler that touches
 * customer data, and scope every query by `workspace.id`.
 */
export async function getContext(): Promise<Context> {
  const session = await getSession();
  if (!session) redirect("/login");
  const ctx = await getOptionalContext();
  if (!ctx) redirect("/welcome");
  return ctx;
}
