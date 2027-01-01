// Which address is a path of this app and of no other. For `?next=` and for the way back from another site.
import { line } from "@/lib/input";

const BASE = "http://own-path.invalid";
const CONTROL = /[\u0000-\u001f\u007f]/;
const nextPath = line(2048);
/** "//host" or "/\\host": a browser reads either as a link to another host. */
const PROTOCOL_RELATIVE = /^\/[\/\\]/;

/**
 * A path of this app, in its resolved form, or null. Browsers drop tabs and newlines and treat `\` as `/`, so
 * "/\t/evil.example" or "/\\evil.example" would leave the site: reject control characters and backslashes outright,
 * reject anything that decodes to a protocol-relative "//", then resolve it against a fixed origin, require that origin
 * to survive, and require the resolved path not to be protocol-relative either.
 */
export function ownPath(value: unknown): string | null {
  const next = nextPath.safeParse(value).data;
  if (next === undefined || !next.startsWith("/") || next.includes("\\")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return null;
  }
  if (CONTROL.test(decoded) || PROTOCOL_RELATIVE.test(decoded)) return null;
  let url: URL;
  try {
    url = new URL(next, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  // Dot segments can collapse into a protocol-relative path ("/.//evil" and "/a/..//evil" resolve to "//evil"), so
  // judge the resolved path, raw and decoded, and only ever return the resolved form.
  let resolvedDecoded: string;
  try {
    resolvedDecoded = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (PROTOCOL_RELATIVE.test(url.pathname) || PROTOCOL_RELATIVE.test(resolvedDecoded)) return null;
  return url.pathname + url.search + url.hash;
}
