import "server-only";
// better-auth instance (email + password, sessions in Postgres). Server-only.
// No /api/auth/* route is mounted: sign up, log in and log out go through our server actions (src/app/(auth)/actions.ts),
// which add workspace creation, rate limiting and generic errors. nextCookies() lets those actions set the cookie.
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { getDb } from "@/db/client";
import { appBaseUrl, sessionCookiePrefix, trustedOrigins } from "@/lib/app-origin";
import { account, session, user, verification } from "@/db/schema";
import { DEFAULT_PREFERENCES, PREFERENCE_KEYS, type Preferences } from "@/lib/format";
import { passwordChange } from "./auth-password";
import { signInMethodGuard } from "./auth-routes";
import { mayOpenSession, refuseDeletedPerson } from "./email-proof";
import { refuseReservedEmail } from "./reserved-email";
import { signIn } from "./sign-in-methods";

type UrlEnv = Readonly<Record<string, string | undefined>>;

/** The URL the app is served at: BETTER_AUTH_URL, else APP_URL. */
export function authBaseUrl(env: UrlEnv = process.env): string | undefined {
  return env.BETTER_AUTH_URL ?? env.APP_URL;
}

/** One rule for every cookie we set: Secure (HTTPS-only) whenever the app is served over TLS. */
export function usesSecureCookies(env: UrlEnv = process.env): boolean {
  return authBaseUrl(env)?.startsWith("https://") ?? false;
}

function preferenceField(key: keyof Preferences) {
  return { type: "string", required: false, input: false, defaultValue: DEFAULT_PREFERENCES[key] } as const;
}

const preferenceFields = Object.fromEntries(PREFERENCE_KEYS.map((key) => [key, preferenceField(key)])) as Record<keyof Preferences, ReturnType<typeof preferenceField>>;

function createAuth() {
  const base = appBaseUrl(process.env);
  return betterAuth({
    appName: "Hourglass",
    baseURL: base?.origin,
    trustedOrigins: trustedOrigins(base),
    secret: process.env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(), { provider: "pg", schema: { user, session, account, verification } }),
    emailAndPassword: { enabled: signIn().password.on, minPasswordLength: 8, maxPasswordLength: 128, autoSignIn: true },
    user: {
      additionalFields: {
        timezone: { type: "string", required: false, defaultValue: "UTC", input: true },
        ...preferenceFields,
        // Nothing marks an account yet. `returned: false` keeps the mark out of every better-auth answer.
        mustConfirmEmail: { type: "boolean", required: false, input: false, returned: false, defaultValue: false },
      },
    },
    // Returning false makes better-auth skip the insert: a refused address creates no user, account or session, and an
    // account that still has to confirm its address gets no session, whichever better-auth call asked for one.
    databaseHooks: {
      user: { create: { before: async (u) => (refuseReservedEmail(u.email) ? false : undefined) } },
      session: { create: { before: async (s) => ((await mayOpenSession(s.userId)) ? undefined : false), after: refuseDeletedPerson } },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      // Reading a session never renews it: only POST /api/session/renew does, which can send the cookie too (CLK-480).
      deferSessionRefresh: true,
      additionalFields: { activeWorkspaceId: { type: "string", required: false, input: false } },
    },
    advanced: {
      // One cookie name per environment (src/lib/app-origin.ts), shared with src/proxy.ts.
      cookiePrefix: sessionCookiePrefix(process.env.APP_ENV),
      // Local http environments can't use Secure cookies.
      useSecureCookies: usesSecureCookies(),
      database: { generateId: () => crypto.randomUUID() },
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax" },
    },
    // Our actions delay repeated failed logins per email + IP (src/server/rate-limit.ts); there is no public HTTP surface to limit here.
    rateLimit: { enabled: false },
    plugins: [signInMethodGuard(), passwordChange(), nextCookies()],
  });
}

export type Auth = ReturnType<typeof createAuth>;

let instance: Auth | undefined;
/** Created on first use so builds and imports never need DATABASE_URL. */
export function getAuth(): Auth {
  instance ??= createAuth();
  return instance;
}
