// The workspace the page on screen shows, and why an action was refused over it (CLK-373 plan, CLK-377). A refusal
// is told by the digest of what the server threw, which is all of a server error that a production build hands the
// browser. The server's side is src/server/context.ts, which imports this module too: no React hook may live here.

/** The request header that names the workspace of the page a write comes from. */
export const ACTION_HEADER = "x-action-workspace";
/**
 * The same for a read of a page: a navigation, a refresh or a prefetch. Two names, because Next answers an action's
 * `redirect()` by requesting the target with the action's headers copied on, and a switch must not refuse its own.
 */
export const PAGE_HEADER = "x-page-workspace";

/** The page shows another workspace than the session's. */
export const WORKSPACE_CHANGED = "WORKSPACE_CHANGED";
/** The action did not say which workspace its page shows. */
export const WORKSPACE_MISSING = "WORKSPACE_MISSING";

export const WORKSPACE_FAILURES = ["other-workspace", "moving-workspace", "no-workspace"] as const;
export type WorkspaceFailure = (typeof WORKSPACE_FAILURES)[number];

/** Null outside the shell. */
export function shownWorkspace(): { id: string; name: string } | null {
  const { workspace: id, workspaceName: name } = document.querySelector<HTMLElement>("[data-workspace]")?.dataset ?? {};
  return id && name ? { id, name } : null;
}

/** Puts the shown workspace on the requests of server actions and of page reads. Every other request passes untouched. */
export function sendShownWorkspace(): void {
  const send = window.fetch;
  window.fetch = (input, init) => {
    const shown = shownWorkspace();
    if (!shown) return send(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const name = headers.has("next-action") ? ACTION_HEADER : headers.has("rsc") && !isMoving() ? PAGE_HEADER : null;
    if (!name) return send(input, init);
    headers.set(name, shown.id);
    return send(input, { ...init, headers });
  };
}

/** How long this tab's own switch or Leave may keep page reads unnamed and the page inert. */
export const MOVE_LIMIT_MS = 10_000;

// This tab's own switch or Leave: sent (running), answered with a redirect that the shell has not drawn yet
// (answered), or lost (unconfirmed). Browser state only: the server never moves it.
let move: "running" | "answered" | "unconfirmed" | null = null;
let expired = false;
let limit: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const tell = () => listeners.forEach((listener) => listener());

function enter(next: typeof move): void {
  clearTimeout(limit);
  move = next;
  expired = false;
  if (next === "running" || next === "answered") {
    limit = setTimeout(() => {
      expired = true;
      tell();
    }, MOVE_LIMIT_MS);
  }
  tell();
}

/** True while page reads go unnamed and nothing on the page can be used. */
export const isMoving = () => (move === "running" || move === "answered") && !expired;

export function subscribeMoving(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** For the call of an action that takes this tab to another workspace. A late redirect starts the limit again. */
export async function movingWorkspace<T>(run: () => Promise<T>): Promise<T> {
  enter("running");
  try {
    const answer = await run();
    enter(null);
    return answer;
  } catch (error) {
    enter(String((error as { digest?: unknown } | null)?.digest).startsWith("NEXT_REDIRECT") ? "answered" : "unconfirmed");
    throw error;
  }
}

/** The server has drawn the shell again. Of a switch still running, it says nothing. */
export function shellRedrawn(): void {
  if (move !== "running") enter(null);
}

/** Which of the two refusals this is, or null: an error, or the Stop route's answer. */
export function refusedDigest(error: unknown): typeof WORKSPACE_CHANGED | typeof WORKSPACE_MISSING | null {
  const digest = typeof error === "object" && error !== null && "digest" in error ? error.digest : undefined;
  return digest === WORKSPACE_CHANGED || digest === WORKSPACE_MISSING ? digest : null;
}

/** `before`: `shownWorkspace()` when the person pressed. Null when the error is not one of the two digests. */
export function workspaceFailure(error: unknown, before: { id: string } | null): WorkspaceFailure | null {
  const digest = refusedDigest(error);
  if (digest === WORKSPACE_MISSING) return "no-workspace";
  if (digest !== WORKSPACE_CHANGED) return null;
  if (move) return "moving-workspace";
  const now = shownWorkspace();
  return before && now && now.id !== before.id ? "moving-workspace" : "other-workspace";
}
