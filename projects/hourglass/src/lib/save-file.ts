import type { ActionFailure } from "./action-failure";

const REVOKE_AFTER_MS = 40_000;
/** The download routes' own refusals, written to be read by the person downloading. */
const EXPLAINED = [400, 503];

/** Why no file was saved: the route's own words, or what happened to the request. */
export type Unsaved = { refusal: string } | { failure: Extract<ActionFailure, "signed-out">; loginUrl: string } | { failure: Extract<ActionFailure, "server-error" | "no-answer"> };

/** Saves the file a download route answers with, once all of it has arrived. Null when it is saved. */
export async function download(href: string): Promise<Unsaved | null> {
  try {
    const res = await fetch(href);
    if (res.redirected) return { failure: "signed-out", loginUrl: res.url };
    const type = res.headers.get("content-type") ?? "";
    // Plain text only: a proxy in front of the app may answer 503 with a page of HTML.
    if (EXPLAINED.includes(res.status) && type.startsWith("text/plain")) return { refusal: await res.text() };
    if (!res.ok || !type.startsWith("text/csv")) return { failure: "server-error" };
    await save(res);
    return null;
  } catch {
    return { failure: "no-answer" };
  }
}

async function save(res: Response) {
  // Rejects when the connection breaks off half way, so a part is never saved as the file.
  const href = URL.createObjectURL(await res.blob());
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "hourglass.csv";
  Object.assign(document.createElement("a"), { href, download: name }).click();
  // Not at once: Safari may still be reading the file after the click returns.
  setTimeout(() => URL.revokeObjectURL(href), REVOKE_AFTER_MS);
}
