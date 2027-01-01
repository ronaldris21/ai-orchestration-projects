import "server-only";
// The only way server code learns who is calling and in which workspace. Everything comes from the session cookie,
// validated by better-auth against the session table; nothing is read from client input (form fields, query, body).
//
// One thing the client does say (CLK-379): which workspace its page shows. It chooses nothing. A request that names
// another one than the session's is refused, so that a tab left behind by a switch in another never writes or reads
// into a workspace it doesn't show.
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/db/client";
import type { WorkspaceRole } from "@/db/schema";
import { parsePreferences, type Preferences } from "@/lib/format";
import { renewInMs } from "@/lib/session-renewal";
import { ACTION_HEADER, PAGE_HEADER, WORKSPACE_CHANGED, WORKSPACE_MISSING } from "@/lib/shown-workspace";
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

/** Thrown before anything is read or written. `shown` is null when the request named no workspace. */
export class WorkspaceRefused extends Error {
  /** All of it that a production build hands the browser. */
  readonly digest: string;

  constructor(readonly shown: string | null) {
    super(shown === null ? "The request names no workspace." : "The page shows another workspace than the session's.");
    this.name = "WorkspaceRefused";
    this.digest = shown === null ? WORKSPACE_MISSING : WORKSPACE_CHANGED;
  }
}

const mark = cache(() => ({}));

/**
 * Only a render may go without naming a workspace. Two signals, both needed, because each can fail alone: Next's
 * phase also reads "render" for work an action left running after its answer, and React's cache() keeps a value only
 * inside a render. Only a real build proves both (tests/e2e/two-workspaces.spec.ts, in the release gate).
 */
const rendering = () => workUnitAsyncStorage.getStore()?.phase === "render" && mark() === mark();

async function signedInContext(): Promise<Context> {
  const session = await getSession();
  if (!session) redirect("/login");
  const ctx = await getOptionalContext();
  if (!ctx) redirect("/welcome");
  return ctx;
}

async function checkedContext(shown: string | null): Promise<Context> {
  const ctx = await signedInContext();
  if (shown !== ctx.workspace.id) throw new WorkspaceRefused(shown);
  return ctx;
}

/** Outside a render: one context per request, keyed by its headers, so that a switch can't land between two reads. */
const perRequest = new WeakMap<object, Promise<Context>>();

/**
 * `{ user, workspace, role }` for the current request. Redirects to /login without a session, and to /welcome when
 * the user belongs to no workspace. Call it at the top of every page, server action and route handler that touches
 * customer data, before anything is written, and scope every query by `workspace.id`.
 *
 * Throws `WorkspaceRefused` when the request's page shows another workspace than the session's. Outside a render it
 * must name one: actions and the Stop route by a header; a download by `link`, the workspace its address names.
 */
export async function getContext(link?: { workspaceId: string | null }): Promise<Context> {
  if (rendering()) {
    const ctx = await signedInContext();
    const shown = (await headers()).get(PAGE_HEADER);
    if (shown !== null && shown !== ctx.workspace.id) throw new WorkspaceRefused(shown);
    return ctx;
  }
  const request = await headers();
  let context = perRequest.get(request);
  if (!context) {
    context = checkedContext(link ? link.workspaceId : request.get(ACTION_HEADER));
    perRequest.set(request, context);
  }
  return context;
}
