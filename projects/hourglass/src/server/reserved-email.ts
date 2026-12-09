import "server-only";
// Production refuses `.test` addresses (RFC 2606 / RFC 6761: never delegated, so no real person owns one). The seeded
// persona logins live there, and a stranger registering one first would break the deploy's signed-in smoke.
import { domainToASCII } from "node:url";

export const RESERVED_EMAIL_ENVS: readonly string[] = ["development", "testing", "e2e", "preview", "rehearsal"];

type Env = Readonly<Record<string, string | undefined>>;

/** True for a domain that is `test` or ends in `.test`, after case, fullwidth, ideographic-dot and trailing-dot folding. An address with no usable domain counts as reserved. */
export function isReservedTestEmail(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at < 0) return true;
  const ascii = domainToASCII(email.slice(at + 1).trim()).replace(/\.+$/, "");
  if (ascii === "") return true;
  return ascii === "test" || ascii.endsWith(".test");
}

/** Allow-list, so an unset or mistyped APP_ENV turns the gate on instead of off. */
export function reservedEmailsAllowed(env: Env): boolean {
  return env.APP_ENV !== undefined && RESERVED_EMAIL_ENVS.includes(env.APP_ENV);
}

/** True when `email` must not be used to create a user or an invite in this environment. */
export function refuseReservedEmail(email: string, env: Env = process.env): boolean {
  return isReservedTestEmail(email) && !reservedEmailsAllowed(env);
}
