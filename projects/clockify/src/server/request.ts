// Small helpers for server actions: client IP, safe redirect targets, form field reads.
import { headers } from "next/headers";

/** Best-effort client IP for rate limiting. Behind no proxy, Next sets x-forwarded-for from the socket. */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}

/** Only same-site relative paths, so `?next=` can't send users to another origin. */
export function safeNext(value: unknown, fallback = "/tracker"): string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : fallback;
}

export function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}

/** True for an IANA zone the runtime knows (e.g. "America/Chicago", "UTC"). */
export function isTimeZone(value: string): boolean {
  if (!value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
