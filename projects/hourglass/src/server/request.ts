import "server-only";
// Small helpers for server actions: client IP, safe redirect targets, form field reads.
import { headers } from "next/headers";
import { z } from "zod";
import { HOME_HREF } from "@/config/home";
import { line } from "@/lib/input";
import { collapseName } from "@/lib/names";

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
export function safeNext(value: unknown, fallback: string = HOME_HREF): string {
  const next = nextPath.safeParse(value).data;
  if (next === undefined || !next.startsWith("/") || next.includes("\\")) return fallback;
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return fallback;
  }
  if (CONTROL.test(decoded) || PROTOCOL_RELATIVE.test(decoded)) return fallback;
  let url: URL;
  try {
    url = new URL(next, NEXT_BASE);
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
 * What a refused text field reads as. Callers trim or allow-list their field, so this gets that caller's own "invalid"
 * answer; "" would instead pick up an `|| default` such as the invite form's "member". The one exception, signUp's
 * hidden invite token, redirects to the invite page, which finds no such invite.
 */
const REFUSED = " ";

/** A form field, or "" when it is absent. A refused value reads as REFUSED, or as "" for a secret. */
export function field(form: FormData, name: string): string {
  const v = form instanceof FormData ? form.get(name) : null;
  if (v === null) return "";
  if (SECRET_FIELDS.has(name)) return secretField.safeParse(v).data ?? "";
  return textField.safeParse(v).data ?? REFUSED;
}

/** A person's or workspace's name. */
const NAME_MAX = 80;
const rawName = z.string().max(FIELD_MAX);
const sizedName = z.string().min(1).max(NAME_MAX);
const printableName = line(NAME_MAX);

export type NameRead = { ok: true; value: string } | { ok: false; reason: "length" | "control"; error: string };

/**
 * A person's or workspace's name from a form. Whitespace collapses before the control-character check, so a pasted tab
 * is a space, not a refusal. `lengthError` is the form's answer to a blank or too long name.
 */
export function nameField(form: FormData, key: string, lengthError: string): NameRead {
  const value = collapseName(rawName.safeParse(form instanceof FormData ? (form.get(key) ?? "") : "").data ?? "");
  if (!sizedName.safeParse(value).success) return { ok: false, reason: "length", error: lengthError };
  const printable = printableName.safeParse(value);
  return printable.success ? { ok: true, value } : { ok: false, reason: "control", error: printable.error.issues[0]!.message };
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
