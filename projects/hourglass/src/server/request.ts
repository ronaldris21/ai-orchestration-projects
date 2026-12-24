import "server-only";
// Small helpers for server actions: client IP, safe redirect targets, form field reads.
import { headers } from "next/headers";
import { z } from "zod";
import { line } from "@/lib/input";

/**
 * The client IP from a trusted reverse proxy, or null when none is configured. X-Forwarded-For is client-controlled
 * (Next only fills it when it is missing), so it is believed only when TRUSTED_PROXY_HOPS says how many proxies we
 * run: the address the outermost trusted proxy saw is the hop-th entry from the right. Locally there is no proxy, so
 * callers get null and rate-limit on the account (email) instead of an IP an attacker can rotate.
 */
export function trustedClientIp(forwardedFor: string | null, trustedHops: string | undefined): string | null {
  const hops = Number(trustedHops);
  if (!Number.isInteger(hops) || hops < 1 || !forwardedFor) return null;
  const chain = forwardedFor
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return chain.length >= hops ? (chain[chain.length - hops] ?? null) : null;
}

export async function clientIp(): Promise<string | null> {
  return trustedClientIp((await headers()).get("x-forwarded-for"), process.env.TRUSTED_PROXY_HOPS);
}

const NEXT_BASE = "http://hourglass.invalid";
const CONTROL = /[\u0000-\u001f\u007f]/;
const nextPath = line(2048);
/** "//host" or "/\\host": a browser reads either as a link to another host. */
const PROTOCOL_RELATIVE = /^\/[\/\\]/;

/**
 * A same-origin path for `?next=`, or the fallback. Browsers drop tabs and newlines and treat `\` as `/`, so
 * "/\t/evil.example" or "/\\evil.example" would leave the site: reject control characters and backslashes outright,
 * reject anything that decodes to a protocol-relative "//", then resolve it against a fixed origin, require that origin
 * to survive, and require the resolved path not to be protocol-relative either.
 */
export function safeNext(value: unknown, fallback = "/tracker"): string {
  const sent = nextPath.safeParse(value);
  if (!sent.success) return fallback;
  value = sent.data;
  if (typeof value !== "string" || !value.startsWith("/") || value.includes("\\")) return fallback;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return fallback;
  }
  if (CONTROL.test(decoded) || PROTOCOL_RELATIVE.test(decoded)) return fallback;
  let url: URL;
  try {
    url = new URL(value, NEXT_BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== NEXT_BASE) return fallback;
  // Dot segments can collapse into a protocol-relative path ("/.//evil" and "/a/..//evil" resolve to "//evil"), so
  // judge the resolved path, raw and decoded, and only ever return the resolved form.
  let resolvedDecoded: string;
  try {
    resolvedDecoded = decodeURIComponent(url.pathname);
  } catch {
    return fallback;
  }
  if (PROTOCOL_RELATIVE.test(url.pathname) || PROTOCOL_RELATIVE.test(resolvedDecoded)) return fallback;
  return url.pathname + url.search + url.hash;
}

/** Secrets are hashed, never stored as text, so any character is allowed: refusing one could lock an account out. */
const SECRET_FIELDS = new Set(["password", "currentPassword", "newPassword", "confirmPassword"]);
const FIELD_MAX = 4096;
const textField = line(FIELD_MAX);
const secretField = z.string().max(FIELD_MAX);
/**
 * What a refused text field reads as. Every caller trims or allow-lists its field, so this gets that caller's own
 * "invalid" answer; "" would instead pick up an `|| default` such as the invite form's "member".
 */
const REFUSED = " ";

/** A form field, or "" when it is absent. A value that is not a bounded, clean string is never passed on. */
export function field(form: FormData, name: string): string {
  const v = form instanceof FormData ? form.get(name) : null;
  if (v === null) return "";
  if (SECRET_FIELDS.has(name)) return secretField.safeParse(v).data ?? "";
  return textField.safeParse(v).data ?? REFUSED;
}

const timeZoneName = line(64);

/** True for an IANA zone the runtime knows (e.g. "America/Chicago", "UTC"). */
export function isTimeZone(value: string): boolean {
  if (!value || !timeZoneName.safeParse(value).success) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
