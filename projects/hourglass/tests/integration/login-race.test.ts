import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";

const jar = vi.hoisted(() => ({ deleted: [] as { name: string; path?: string }[] }));
const revoke = vi.hoisted(() => ({ failNext: false }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: () => undefined,
    getAll: () => [],
    has: () => false,
    set: () => {},
    delete: (arg: { name: string; path?: string }) => void jar.deleted.push(arg),
  }),
}));

vi.mock("@/server/credential-stamp", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/credential-stamp")>();
  return {
    ...real,
    revokeIfCredentialChanged: (...args: Parameters<typeof real.revokeIfCredentialChanged>) => {
      if (revoke.failNext) {
        revoke.failNext = false;
        throw new Error("statement timeout");
      }
      return real.revokeIfCredentialChanged(...args);
    },
  };
});

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

let registerAccount: typeof import("@/server/signup").registerAccount;
let getAuth: typeof import("@/server/auth").getAuth;
let sessions: typeof import("@/server/sessions");
let logIn: typeof import("@/app/(auth)/actions").logIn;
let createLoginGuard: typeof import("@/server/rate-limit").createLoginGuard;
let createAttemptCeiling: typeof import("@/server/rate-limit").createAttemptCeiling;
let checkLogin: typeof import("@/server/rate-limit").checkLogin;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.APP_ENV = "testing";
  process.env.BETTER_AUTH_SECRET = "login-race-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = "http://localhost:3398";
  ({ registerAccount } = await import("@/server/signup"));
  ({ getAuth } = await import("@/server/auth"));
  sessions = await import("@/server/sessions");
  ({ logIn } = await import("@/app/(auth)/actions"));
  ({ createLoginGuard, createAttemptCeiling, checkLogin } = await import("@/server/rate-limit"));
});

afterEach(() => {
  vi.restoreAllMocks();
  jar.deleted.length = 0;
  revoke.failNext = false;
});

afterAll(async () => {
  await sql.end();
});

const OLD = "correct horse battery";
const NEW = "a brand new passphrase";
const WRONG = "not-the-password";
const DAY = 24 * 60 * 60 * 1_000;
let t0 = Date.UTC(2110, 0, 1);
const quietGuard = () => createLoginGuard({ ceiling: { ...createAttemptCeiling(), sweepSoon: () => {} } });
let counter = 0;
const fresh = () => `race-${process.pid}-${counter++}@example.test`;

async function account(email: string) {
  const made = await registerAccount({ name: "Tester", email, password: OLD, timezone: "UTC", workspaceName: "Space" });
  expect(made.ok).toBe(true);
  const [u] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
  await sql`delete from session where user_id = ${u!.id}`;
  return u!.id;
}

async function signIn(email: string, password = OLD) {
  const res = await getAuth().api.signInEmail({ body: { email, password }, returnHeaders: true });
  const headers = new Headers({
    cookie: res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  });
  const got = await getAuth().api.getSession({ headers });
  if (!got) throw new Error("no session");
  const s = got.session as typeof got.session & { activeWorkspaceId?: string | null };
  return {
    token: res.response.token,
    headers,
    session: { user: { id: got.user.id, name: got.user.name, email: got.user.email, timezone: "UTC", prefs: DEFAULT_PREFERENCES }, sessionId: s.id, activeWorkspaceId: s.activeWorkspaceId ?? null },
  };
}

const tokens = async (userId: string) => (await db.select({ token: schema.session.token }).from(schema.session).where(eq(schema.session.userId, userId))).map((r) => r.token).sort();

function loginForm(email: string, password: string) {
  const form = new FormData();
  form.set("email", email);
  form.set("password", password);
  return form;
}

type Outcome = { redirect: string } | { state: unknown };
async function loginOutcome(email: string, password: string): Promise<Outcome> {
  try {
    return { state: await logIn(undefined, loginForm(email, password)) };
  } catch (err) {
    const digest = (err as { digest?: unknown } | null)?.digest;
    if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw err;
    return { redirect: digest.split(";")[2] ?? "" };
  }
}

/** Parks the next password verify after it has accepted the password, which is exactly between better-auth's hash read and its session insert. */
async function stallNextVerify() {
  const ctx = await getAuth().$context;
  const real = ctx.password.verify;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let reach!: () => void;
  const reached = new Promise<void>((r) => (reach = r));
  vi.spyOn(ctx.password, "verify").mockImplementationOnce(async (data) => {
    const ok = await real(data);
    reach();
    await gate;
    return ok;
  });
  return { reached, release };
}

const changeToNew = (a: Awaited<ReturnType<typeof signIn>>) =>
  sessions.changeMyPassword(a.session, { currentPassword: OLD, newPassword: NEW, confirmPassword: NEW }, { headers: a.headers, ip: null, guard: quietGuard(), now: (t0 += 366 * DAY) });

describe("a login that races a password change", () => {
  it("L1: keeps no session, answers like a wrong password and clears the cookie", async () => {
    const email = fresh();
    const userId = await account(email);
    const a = await signIn(email);
    const stall = await stallNextVerify();
    const run = vi.spyOn(checkLogin, "run");

    const racing = loginOutcome(email, OLD);
    await stall.reached;
    expect(await changeToNew(a)).toEqual({ ok: true });
    const afterChange = await tokens(userId);
    expect(afterChange).toHaveLength(1);
    expect(afterChange).not.toContain(a.token);
    stall.release();

    const outcome = await racing;
    const wrong = await loginOutcome(fresh(), WRONG);
    expect(wrong).toEqual({ state: { error: "Invalid email or password." } });
    expect(outcome).toEqual(wrong);
    expect(await tokens(userId)).toEqual(afterChange);
    // The guard's own verdict, not its login_attempts row: other test files sweep that shared table.
    expect(await run.mock.results[0]!.value).toEqual({ ok: false, rejected: true });
    const name = (await getAuth().$context).authCookies.sessionToken.name;
    expect(jar.deleted).toEqual([{ name, path: "/", secure: false }]);
  });

  it("L2: with no password change the same stall still logs in and keeps exactly one session", async () => {
    const email = fresh();
    const userId = await account(email);
    const stall = await stallNextVerify();
    const run = vi.spyOn(checkLogin, "run");

    const racing = loginOutcome(email, OLD);
    await stall.reached;
    stall.release();

    expect(await racing).toEqual({ redirect: "/tracker" });
    expect(await tokens(userId)).toHaveLength(1);
    expect(jar.deleted).toEqual([]);
    expect(await run.mock.results[0]!.value).toEqual({ ok: true });
  });

  it("L3: a credential stamp with microsecond precision is not a change", async () => {
    const email = fresh();
    const userId = await account(email);
    await sql`update account set updated_at = '2026-01-01 00:00:00.123456+00' where user_id = ${userId}`;

    expect(await loginOutcome(email, OLD)).toEqual({ redirect: "/tracker" });
    expect(await tokens(userId)).toHaveLength(1);
    expect(jar.deleted).toEqual([]);
  });

  it("L4: revokeIfCredentialChanged keeps the row for the current stamp and deletes it for a moved or missing one", async () => {
    const { credentialStamp, revokeIfCredentialChanged } = await import("@/server/credential-stamp");
    const email = fresh();
    const userId = await account(email);
    const other = fresh();
    const otherId = await account(other);
    const otherSession = await signIn(other);

    const stamp = await credentialStamp(email);
    expect(stamp).toMatch(/^\d+(\.\d+)?$/);
    const first = await signIn(email);
    expect(await revokeIfCredentialChanged(first.token, stamp)).toBe(false);
    expect(await tokens(userId)).toEqual([first.token]);

    await sql`update account set updated_at = updated_at + interval '1 microsecond' where user_id = ${userId}`;
    expect(await revokeIfCredentialChanged(first.token, stamp)).toBe(true);
    expect(await tokens(userId)).toEqual([]);

    const second = await signIn(email);
    expect(await revokeIfCredentialChanged(second.token, null)).toBe(true);
    expect(await tokens(userId)).toEqual([]);

    expect(await credentialStamp(fresh())).toBeNull();
    expect(await revokeIfCredentialChanged(second.token, stamp)).toBe(false);
    expect(await tokens(otherId)).toEqual([otherSession.token]);
  });

  it("L5: when the check itself throws, the new session and its cookie are removed before the error propagates", async () => {
    const email = fresh();
    const userId = await account(email);
    revoke.failNext = true;

    await expect(loginOutcome(email, OLD)).rejects.toThrow("statement timeout");

    expect(await tokens(userId)).toEqual([]);
    const name = (await getAuth().$context).authCookies.sessionToken.name;
    expect(jar.deleted).toEqual([{ name, path: "/", secure: false }]);
  });
});
