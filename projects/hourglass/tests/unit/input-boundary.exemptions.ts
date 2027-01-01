/**
 * The only two lists that silence tests/unit/input-boundary.test.ts (CLK-49). Keys are the ones the failure prints.
 * An entry whose problem is gone fails the test, so neither list outlives its reason.
 */

/** Permanent exemptions, each with why no schema is needed. */
export const EXEMPT: Record<string, string> = {
  "src/proxy.ts:proxy(request)":
    "takes no input of its own: it compares the Host header with an allow-list and checks that a session cookie exists, and stores or parses nothing",
  "src/app/api/billing/webhook/[provider]/route.ts:POST(request)":
    "the signature is over the exact bytes, so nothing may parse them before it is checked. At most 256 KB are read, and the provider's adapter checks the signed content with zod",
  "src/app/api/billing/webhook/[provider]/route.ts:POST({ params })": "the name is only compared with the configured provider's, and anything else is a 404",
  "src/app/api/session/renew/route.ts:POST(request)":
    "takes no input: it reads only the Origin header, compared with an allow-list, and the session cookie, which better-auth checks; the body is never read",
};

/** Temporary: violations in files another open ticket is rewriting. That ticket fixes the schema and deletes the line. */
export const TODO: Record<string, { tickets: string; why: string }> = {};
