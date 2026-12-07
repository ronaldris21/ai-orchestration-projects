import "server-only";
// better-auth instance (email + password, sessions in Postgres). Server-only.
// No /api/auth/* route is mounted: sign up, log in and log out go through our server actions (src/app/(auth)/actions.ts),
// which add workspace creation, rate limiting and generic errors. nextCookies() lets those actions set the cookie.
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { refuseReservedEmail } from "./reserved-email";

/** The app URL plus its localhost/127.0.0.1 twin, so either spelling of a local URL passes the origin check. */
export function trustedOrigins(baseURL: string | undefined): string[] {
  if (!baseURL) return [];
  const u = new URL(baseURL);
  const out = new Set([u.origin]);
  if (u.hostname === "localhost") out.add(u.origin.replace("//localhost", "//127.0.0.1"));
  if (u.hostname === "127.0.0.1") out.add(u.origin.replace("//127.0.0.1", "//localhost"));
  return [...out];
}

function createAuth() {
  const baseURL = process.env.BETTER_AUTH_URL ?? process.env.APP_URL;
  return betterAuth({
    appName: "Hourglass",
    baseURL,
    trustedOrigins: trustedOrigins(baseURL),
    secret: process.env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(), { provider: "pg", schema }),
    emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128, autoSignIn: true },
    user: {
      additionalFields: { timezone: { type: "string", required: false, defaultValue: "UTC", input: true } },
    },
    // Returning false makes better-auth skip the insert, so a refused address creates no user, account or session.
    databaseHooks: { user: { create: { before: async (u) => (refuseReservedEmail(u.email) ? false : undefined) } } },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      additionalFields: { activeWorkspaceId: { type: "string", required: false, input: false } },
    },
    advanced: {
      cookiePrefix: "hourglass",
      // Secure (HTTPS-only) cookies whenever the app is served over TLS; local http environments can't use them.
      useSecureCookies: baseURL?.startsWith("https://") ?? false,
      database: { generateId: () => crypto.randomUUID() },
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax" },
    },
    // Our actions delay repeated failed logins per email + IP (src/server/rate-limit.ts); there is no public HTTP surface to limit here.
    rateLimit: { enabled: false },
    plugins: [nextCookies()],
  });
}

export type Auth = ReturnType<typeof createAuth>;

let instance: Auth | undefined;
/** Created on first use so builds and imports never need DATABASE_URL. */
export function getAuth(): Auth {
  instance ??= createAuth();
  return instance;
}
