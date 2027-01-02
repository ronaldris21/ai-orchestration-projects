// Which address is a path of this app and of no other. For `?next=` and for the way back from another site.
import { line } from "@/lib/input";

const BASE = "http://own-path.invalid";
const CONTROL = /[\u0000-\u001f\u007f]/;
const nextPath = line(2048);
/** "//host" or "/\\host": a browser reads either as a link to another host. */
const PROTOCOL_RELATIVE = /^\/[\/\\]/;

/** Whether the text, decoded, names no other host and holds no control character. */
function harmless(text: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    return false;
  }
  return !CONTROL.test(decoded) && !PROTOCOL_RELATIVE.test(decoded);
}

/**
 * A path of this app, in its resolved form, or null. Browsers drop tabs and newlines and treat `\` as `/`, so
 * "/\t/evil.example" or "/\\evil.example" would leave the site: reject control characters and backslashes outright,
 * reject anything that decodes to a protocol-relative "//", then resolve it against a fixed origin, require that origin
 * to survive, and require the resolved path not to be protocol-relative either.
 */
export function ownPath(value: unknown): string | null {
  const next = nextPath.safeParse(value).data;
  if (next === undefined || !next.startsWith("/") || next.includes("\\") || !harmless(next)) return null;
  let url: URL;
  try {
    url = new URL(next, BASE);
  } catch {
    return null;
  }
  // Dot segments can collapse into a protocol-relative path ("/.//evil" and "/a/..//evil" resolve to "//evil"), so
  // judge the resolved path too, raw and decoded, and only ever return the resolved form.
  if (url.origin !== BASE || PROTOCOL_RELATIVE.test(url.pathname) || !harmless(url.pathname)) return null;
  return url.pathname + url.search + url.hash;
}
