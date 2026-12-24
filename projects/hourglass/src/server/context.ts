import "server-only";
// The only way server code learns who is calling and in which workspace. Everything comes from the session cookie,
// validated by better-auth against the session table; nothing is read from client input (form fields, query, body).
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/db/client";
import type { WorkspaceRole } from "@/db/schema";
import { parsePreferences, type Preferences } from "@/lib/format";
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

/** The signed-in user and session id, or null. Cached per request. */
export const getSession = cache(async (): Promise<Session | null> => {
  const result = await getAuth().api.getSession({ headers: await headers() });
  if (!result) return null;
  const u = result.user as typeof result.user & { timezone?: string | null };
  const s = result.session as typeof result.session & { activeWorkspaceId?: string | null };
  return {
    user: { id: u.id, name: u.name, email: u.email, timezone: u.timezone ?? "UTC", prefs: parsePreferences(u) },
    sessionId: s.id,
    activeWorkspaceId: s.activeWorkspaceId ?? null,
  };
});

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
