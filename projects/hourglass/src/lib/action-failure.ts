// Why a server action called from the browser threw, so that a screen says something true about it (CLK-307, CLK-170).
// Read from what Next does, not from error texts: a production build hides the server's.
import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";

export type ActionFailure =
  /** The request or its answer was lost: the action may or may not have run. */
  | "no-answer"
  /** No session cookie, so the proxy sent the request to /login: the action did not run. */
  | "signed-out"
  /** This page was built before the last deploy and the server does not know its action: it did not run. */
  | "outdated"
  /** The action threw, or the answer was not one of Next's: it may or may not have run. */
  | "server-error";

/** For the `catch` of a server action call. Next's own redirects and not-found are thrown on. */
export async function actionFailure(error: unknown): Promise<ActionFailure> {
  unstable_rethrow(error);
  if (unstable_isUnrecognizedActionError(error)) return "outdated";
  // What `fetch` rejects with when there is no connection or it drops.
  if (error instanceof TypeError) return "no-answer";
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

const REASONS: Record<ActionFailure, string> = {
  "no-answer": "no answer from the server. Check your connection and try again.",
  "signed-out": "you are signed out. Log in in a new tab, then try again.",
  outdated: "the app was updated after this page was opened. Reload the page.",
  "server-error": "something went wrong on the server. Try again, or reload the page.",
};

/** `tried` reads after "Couldn't", `done` after "Couldn't confirm that": the second is for an action that may have run. */
export function failureText(failure: ActionFailure, { tried, done }: { tried: string; done: string }): string {
  const didNotRun = failure === "signed-out" || failure === "outdated";
  return `${didNotRun ? `Couldn't ${tried}` : `Couldn't confirm that ${done}`}: ${REASONS[failure]}`;
}

/** Where to log in again and come back. Open it in a new tab, so that what the person chose stays on this one. */
export const loginHref = (path: string) => `/login?next=${encodeURIComponent(path)}`;
