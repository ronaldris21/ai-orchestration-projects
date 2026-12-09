import { isAPIError } from "better-auth/api";
import { afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { getAuth } from "@/server/auth";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {}, has: () => false }),
}));

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.APP_ENV = "testing";
  process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-at-least-32-chars";
  process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
});

/** Next's redirect() throws an error whose digest names the target. */
async function redirectTarget(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  const digest = (err as { digest?: unknown } | null)?.digest;
  if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw new Error(`expected a redirect, got ${String(err)}`);
  return digest.split(";")[2] ?? "";
}

/**
 * What better-call throws for a refused credential or a missing session once Next has bundled it: an `APIError` by name,
 * but not an instance of better-auth's subclass, so `instanceof APIError` is false while `isAPIError` is true.
 */
function bundledApiError(message: string): Error {
  const err = new Error(message);
  err.name = "APIError";
  return err;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("auth actions turn better-auth's refusals into form state, not a thrown error", () => {
  it("logIn with credentials better-auth refuses returns the login error", async () => {
    const { logIn } = await import("@/app/(auth)/actions");
    const form = new FormData();
    form.set("email", `nobody-${process.pid}@example.test`);
    form.set("password", "not-the-password");
    const refusal = bundledApiError("Invalid email");
    expect(isAPIError(refusal)).toBe(true);
    vi.spyOn(getAuth().api, "signInEmail").mockRejectedValue(refusal);
    expect(await logIn(undefined, form)).toEqual({ error: "Invalid email or password." });
  });

  it("logOut without a session redirects to /login", async () => {
    const { logOut } = await import("@/app/(auth)/actions");
    vi.spyOn(getAuth().api, "signOut").mockRejectedValue(bundledApiError("Failed to get session"));
    expect(await redirectTarget(logOut())).toBe("/login");
  });
});
