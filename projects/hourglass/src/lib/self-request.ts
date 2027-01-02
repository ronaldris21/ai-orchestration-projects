// How the server recognises a request it sent to itself (CLK-493). When a server action redirects, Next fetches the
// target page from the address it listens on, so that the answer carries the page and the browser keeps its document.
// That address is not the one this environment is configured under, so the host gate needs another way to know it.
import { randomBytes, timingSafeEqual } from "node:crypto";

export const SELF_HEADER = "x-self-request";

/** Made when the proxy is loaded, and only in memory: never logged, stored or sent to a browser. */
export const selfKey: string = randomBytes(32).toString("hex");

const METHODS = new Set(["GET", "HEAD", "POST"]);
const LISTENS_ON = ["localhost", "127.0.0.1", "[::1]"];

function sameKey(given: string, own: string): boolean {
  const [a, b] = [Buffer.from(given), Buffer.from(own)];
  return a.length === b.length && timingSafeEqual(a, b);
}

/** `port` is the one the server listens on (Next sets `PORT` to it), which can differ from the published one. */
export function isSelfRequest(req: { host: string | null; method: string; key: string | null }, port: string | undefined, own: string = selfKey): boolean {
  if (!port || req.key === null || !METHODS.has(req.method)) return false;
  return LISTENS_ON.some((name) => req.host === `${name}:${port}`) && sameKey(req.key, own);
}

/**
 * For the headers the proxy hands inward, which Next copies onto its own request. What the caller sent is always
 * dropped. Only a POST can be an action, so nothing else gets the key.
 */
export function markForSelf(headers: Headers, method: string, own: string = selfKey): void {
  headers.delete(SELF_HEADER);
  if (method === "POST") headers.set(SELF_HEADER, own);
}
