// Why a server action called from the browser threw, so that a screen says something true about it (CLK-307, CLK-170).
// Read from what Next does and from error digests, not from error texts: a production build hides the server's.
import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import { shownWorkspace, WORKSPACE_FAILURES, workspaceFailure, type WorkspaceFailure } from "./shown-workspace";

export type ActionFailure =
  /** The request or its answer was lost: the action may or may not have run. */
  | "no-answer"
  /** No session cookie, so the proxy sent the request to /login: the action did not run. */
  | "signed-out"
  /** This page was built before the last deploy and the server does not know its action: it did not run. */
  | "outdated"
  /** The action threw, or the answer was not one of Next's: it may or may not have run. */
  | "server-error"
  /** Refused over the workspace of the page (CLK-373): the action did not run. */
  | WorkspaceFailure;

/**
 * For the `catch` of a server action call. Next's own redirects and not-found are thrown on.
 * `before`: `shownWorkspace()` when the person pressed.
 */
export async function actionFailure(error: unknown, before: { id: string } | null = null): Promise<ActionFailure> {
  unstable_rethrow(error);
  if (unstable_isUnrecognizedActionError(error)) return "outdated";
  // What `fetch` rejects with when there is no connection or it drops.
  if (error instanceof TypeError) return "no-answer";
  const workspace = workspaceFailure(error, before);
  if (workspace) return workspace;
  // What the server threw arrives with a digest and nothing else.
  if (typeof error === "object" && error !== null && "digest" in error) return "server-error";
  return (await signedOut()) ? "signed-out" : "server-error";
}

/** src/proxy.ts redirects any request without a session cookie, this page's too. */
async function signedOut(): Promise<boolean> {
  try {
    const response = await fetch(window.location.href, { method: "HEAD", redirect: "manual", cache: "no-store" });
    return response.type === "opaqueredirect";
  } catch {
    return false;
  }
}

export const MAYBE_AN_EXTENSION = "If this comes back, a browser extension may be blocking it.";

const REASONS: Record<Exclude<ActionFailure, "other-workspace">, string> = {
  "no-answer": "no answer from the server. Check your connection and try again.",
  "signed-out": "you are signed out. Log in in a new tab, then try again.",
  outdated: "the app was updated after this page was opened. Reload the page.",
  "server-error": "something went wrong on the server. Try again, or reload the page.",
  "moving-workspace": "your change of workspace was not confirmed yet. Check the workspace name and try again. If this comes back, reload the page.",
  "no-workspace": `Hourglass couldn't tell which workspace this page shows. Reload the page and try again. ${MAYBE_AN_EXTENSION}`,
};

function otherWorkspace(): string {
  const name = shownWorkspace()?.name;
  const where = name ? `${name}, but you are now in another workspace` : "another workspace than the one you are in now";
  return `this page shows ${where}. If you switched in another tab, switch back there and try again. Otherwise reload the page.`;
}

/** Why, as the second half of a sentence. */
export const failureReason = (failure: ActionFailure) => (failure === "other-workspace" ? otherWorkspace() : REASONS[failure]);

/** Refused before anything ran, so the text can say that nothing was saved. */
const REFUSED = new Set<ActionFailure>(WORKSPACE_FAILURES);
const DID_NOT_RUN = new Set<ActionFailure>(["signed-out", "outdated"]);

/** The action did not run, so nothing was changed by it. */
export const didNotRun = (failure: ActionFailure) => DID_NOT_RUN.has(failure) || REFUSED.has(failure);

/**
 * For a caller that words the failure itself: the action's answer, or why it gave none. The workspace the page shows
 * is noted before the action is sent.
 */
export async function orFailure<T>(run: () => Promise<T>): Promise<T | ActionFailure> {
  const before = shownWorkspace();
  try {
    return await run();
  } catch (error) {
    return actionFailure(error, before);
  }
}

/** `tried` reads after "Couldn't", `done` after "Couldn't confirm that". `done: null` is a read, which changes nothing. */
export type ActionWords = { tried: string; done: string | null };

export function failureText(failure: ActionFailure, { tried, done }: ActionWords): string {
  const reason = failureReason(failure);
  if (done === null || DID_NOT_RUN.has(failure)) return `Couldn't ${tried}: ${reason}`;
  if (REFUSED.has(failure)) return `Couldn't ${tried}, nothing was saved: ${reason}`;
  return `Couldn't confirm that ${done}: ${reason}`;
}

/** Runs an action; what it throws comes back as the caller's own refusal, so the form stays as typed. */
export async function attempt<T>(run: () => Promise<T>, words: ActionWords, refused: (text: string) => T): Promise<T> {
  const before = shownWorkspace();
  try {
    return await run();
  } catch (error) {
    return refused(failureText(await actionFailure(error, before), words));
  }
}

/** Where to log in again and come back. Open it in a new tab, so that what the person chose stays on this one. */
export const loginHref = (path: string) => `/login?next=${encodeURIComponent(path)}`;
