import "server-only";
// Who was calling when a request failed, for the error log line. Called from instrumentation.ts's onRequestError, which
// runs outside the request: it gets the request's headers explicitly and never touches next/headers.
import { getDb } from "@/db/client";
import { type Ids, withIdsTimeout } from "@/lib/error-log";
import { getAuth } from "./auth";
import { resolveMembership } from "./workspaces";

function toHeaders(h: Readonly<Record<string, string | string[] | undefined>>): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(h)) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) headers.append(name, v);
  }
  return headers;
}

async function lookup(headers: Headers) {
  const result = await getAuth().api.getSession({ headers, query: { disableRefresh: true } });
  if (!result) return { userId: null, workspaceId: null };
  const session = result.session as typeof result.session & { activeWorkspaceId?: string | null };
  const membership = await resolveMembership(getDb(), result.user.id, session.activeWorkspaceId ?? null);
  return { userId: result.user.id, workspaceId: membership?.workspace.id ?? null };
}

/** The user and workspace behind a request's session cookie. Null IDs with `idsError` when the lookup fails or takes over `timeoutMs`. */
export async function idsFromHeaders(h: Readonly<Record<string, string | string[] | undefined>>, timeoutMs = 1000): Promise<Ids> {
  return withIdsTimeout(() => lookup(toHeaders(h)), timeoutMs);
}
