// Password changes that overlap another change, a login, a refresh or a log-out. Every ordering is forced with a barrier.
import { createHash } from "node:crypto";
import type { BetterAuthOptions } from "better-auth";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import type { Session } from "@/server/context";
import { holdRow, parkCall, parkVerify, untilBlockedBy } from "./helpers/barrier";

const request = vi.hoisted(() => ({ headers: new Headers(), cookieWrites: [] as string[] }));

vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({
    get: () => undefined,
    getAll: () => [],
    has: () => false,
    set: (name: string) => void request.cookieWrites.push(`set ${name}`),
    delete: (arg: { name: string }) => void request.cookieWrites.push(`delete ${arg.name}`),
  }),
}));

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

let registerAccount: typeof import("@/server/signup").registerAccount;
let getAuth: typeof import("@/server/auth").getAuth;
let sessions: typeof import("@/server/sessions");
let logIn: typeof import("@/app/(auth)/actions").logIn;
let changePasswordAction: typeof import("@/app/(app)/actions").changePasswordAction;
let rateLimit: typeof import("@/server/rate-limit");

beforeAll(async () => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.APP_ENV = "testing";
  process.env.BETTER_AUTH_SECRET = "password-order-test-secret-0123456789";
  process.env.BETTER_AUTH_URL = "http://localhost:3397";
  ({ registerAccount } = await import("@/server/signup"));
  ({ getAuth } = await import("@/server/auth"));
  sessions = await import("@/server/sessions");
  ({ logIn } = await import("@/app/(auth)/actions"));
  ({ changePasswordAction } = await import("@/app/(app)/actions"));
  rateLimit = await import("@/server/rate-limit");
});

type Guard = ReturnType<typeof rateLimit.createLoginGuard>;
let guard: Guard;

beforeEach(() => {
  // No sweep: on this file's far-future clock it would delete other files' live rows from the shared database.
  guard = rateLimit.createLoginGuard({ ceiling: { ...rateLimit.createAttemptCeiling(), sweepSoon: () => {} } });
  request.headers = new Headers();
  request.cookieWrites.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
});

const OLD = "correct horse battery";
const FIRST = "the first new passphrase";
const SECOND = "the second new passphrase";
const DAY = 24 * 60 * 60 * 1_000;
const NOW = Date.UTC(2120, 0, 1);
const LOGIN_PAGE = { redirect: "/login" };
const ENDED = { ok: false, error: "session-ended" };

let counter = 0;
const fresh = () => `order-${process.pid}-${counter++}@example.test`;

type Device = { token: string; headers: Headers; session: Session };

async function account(email = fresh()) {
  const made = await registerAccount({ name: "Tester", email, password: OLD, timezone: "UTC", workspaceName: "Space" });
  expect(made.ok).toBe(true);
  const [u] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
  await sql`delete from session where user_id = ${u!.id}`;
  return { email, userId: u!.id };
}

const cookieHeader = (setCookies: string[]) => new Headers({ cookie: setCookies.map((c) => c.split(";")[0]).join("; ") });

async function signIn(email: string): Promise<Device> {
  const res = await getAuth().api.signInEmail({ body: { email, password: OLD }, returnHeaders: true });
  const headers = cookieHeader(res.headers.getSetCookie());
  const got = await getAuth().api.getSession({ headers });
  if (!got) throw new Error("no session");
  return {
    token: res.response.token,
    headers,
    session: { user: { id: got.user.id, name: got.user.name, email: got.user.email, timezone: "UTC", prefs: DEFAULT_PREFERENCES }, sessionId: got.session.id, activeWorkspaceId: null },
  };
}

const tokens = async (userId: string) => (await sql<{ token: string }[]>`select token from session where user_id = ${userId} order by token`).map((r) => r.token);
const hashOf = async (userId: string) => (await sql<{ password: string }[]>`select password from account where user_id = ${userId}`)[0]!.password;
const password = async () => (await getAuth().$context).password;
const isActive = async (userId: string, candidate: string) => (await password()).verify({ hash: await hashOf(userId), password: candidate });
const sessionOf = (headers: Headers) => getAuth().api.getSession({ headers }).catch(() => null);
/** What POST /api/session/renew does for a session that is due: the only call that writes its new end (CLK-480). */
const renew = (headers: Headers) => getAuth().api.getSession({ headers, method: "POST" }).catch(() => null);
const storedFailures = async (email: string) => {
  const key = createHash("sha256").update(`acct\0${email}`).digest("base64url");
  return (await sql<{ attempts: number }[]>`select attempts from login_attempts where key = ${key}`)[0]?.attempts ?? 0;
};

const change = (d: Device, newPassword: string) =>
  sessions.changeMyPassword(d.session, { currentPassword: OLD, newPassword, confirmPassword: newPassword }, { headers: d.headers, ip: null, guard, now: NOW });

const replace = (d: Device, newPassword: string) =>
  getAuth().api.replacePassword({ body: { currentPassword: OLD, newPassword }, headers: d.headers, returnHeaders: true });

function formOf(fields: Record<string, string>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
}

/** What a server action answered: its state, or where it redirected. */
async function answer(action: Promise<unknown>): Promise<{ redirect: string } | { state: unknown }> {
  try {
    return { state: await action };
  } catch (err) {
    const digest = (err as { digest?: unknown } | null)?.digest;
    if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw err;
    return { redirect: digest.split(";")[2] ?? "" };
  }
}

describe("two password changes at once", () => {
  it("T1: both verified the same password, only the first to commit applies", async () => {
    const { email, userId } = await account();
    const [a, b] = [await signIn(email), await signIn(email)];
    const parked = parkVerify(await password());
    const late = change(b, SECOND);
    await parked.reached;

    expect(await change(a, FIRST)).toEqual({ ok: true });
    const afterFirst = await tokens(userId);
    parked.release();

    expect(await late).toEqual(ENDED);
    expect(afterFirst).toHaveLength(1);
    expect(await tokens(userId)).toEqual(afterFirst);
    expect(await isActive(userId, FIRST)).toBe(true);
    expect(guard.size()).toBe(0);
    expect(await storedFailures(email)).toBe(0);
  });

  it("T1b: the first change's response carries a working session cookie, the later one's carries no cookie", async () => {
    const { email, userId } = await account();
    const [a, b] = [await signIn(email), await signIn(email)];
    const parked = parkVerify(await password());
    const late = replace(b, SECOND);
    await parked.reached;
    const first = await replace(a, FIRST);
    parked.release();
    const second = await late;

    expect(first.response).toEqual({ outcome: "changed" });
    const got = await sessionOf(cookieHeader(first.headers.getSetCookie()));
    expect(await tokens(userId)).toEqual([got?.session.token]);
    expect(second.response).toEqual({ outcome: "superseded" });
    expect(second.headers.getSetCookie()).toEqual([]);
  });

  it("T2: a stored password that moved while no session ended is not overwritten", async () => {
    const { email, userId } = await account();
    const [a] = [await signIn(email), await signIn(email)];
    const before = await tokens(userId);
    const moved = await (await password()).hash(FIRST);
    const parked = parkVerify(await password());
    const late = change(a, SECOND);
    await parked.reached;
    await sql`update account set password = ${moved} where user_id = ${userId}`;
    parked.release();

    expect(await late).toEqual(ENDED);
    expect(await hashOf(userId)).toBe(moved);
    expect(await tokens(userId)).toEqual(before);
  });

  it("T8: the same session twice, one change applies", async () => {
    const { email, userId } = await account();
    const a = await signIn(email);
    const parked = parkVerify(await password());
    const late = change(a, SECOND);
    await parked.reached;
    expect(await change(a, FIRST)).toEqual({ ok: true });
    const afterFirst = await tokens(userId);
    parked.release();

    expect(await late).toEqual(ENDED);
    expect(await isActive(userId, FIRST)).toBe(true);
    expect(afterFirst).toHaveLength(1);
    expect(await tokens(userId)).toEqual(afterFirst);
  });

  it("T13: a session that ends before the endpoint reads it is not counted as a failed attempt", async () => {
    const { email, userId } = await account();
    const [a, b] = [await signIn(email), await signIn(email)];
    const parked = parkCall(getAuth().api, "replacePassword");
    const late = change(b, SECOND);
    await parked.reached;
    expect(await change(a, FIRST)).toEqual({ ok: true });
    parked.release();

    expect(await late).toEqual(ENDED);
    expect(await isActive(userId, FIRST)).toBe(true);
    expect(guard.size()).toBe(0);
    expect(await storedFailures(email)).toBe(0);
  });
});

describe("a password change and the other sessions", () => {
  it("T3: a login that lands while the change is ending sessions keeps none", async () => {
    const { email, userId } = await account();
    const [a, other] = [await signIn(email), await signIn(email)];
    const held = await holdRow(sql, "session", other.session.sessionId);
    const changing = change(a, FIRST);
    await untilBlockedBy(sql, held.pid, 1);
    const login = answer(logIn(undefined, formOf({ email, password: OLD })));
    await Promise.race([login, untilBlockedBy(sql, held.pid, 2)]);
    await held.release();

    expect(await changing).toEqual({ ok: true });
    expect(await login).toEqual({ state: { error: "Invalid email or password." } });
    expect(await tokens(userId)).toHaveLength(1);
    expect(await isActive(userId, FIRST)).toBe(true);
  });

  it("T4: a login that finishes while the change is verifying is ended, another user's session is not", async () => {
    const { email, userId } = await account();
    const other = await account();
    const otherDevice = await signIn(other.email);
    const a = await signIn(email);
    const parked = parkVerify(await password());
    const changing = change(a, FIRST);
    await parked.reached;
    const during = await signIn(email);
    expect(await tokens(userId)).toHaveLength(2);
    parked.release();

    expect(await changing).toEqual({ ok: true });
    const left = await tokens(userId);
    expect(left).toHaveLength(1);
    expect([a.token, during.token]).not.toContain(left[0]);
    expect(await tokens(other.userId)).toEqual([otherDevice.token]);
  });

  it("T5: a session refresh queued behind the change does not bring the session back", async () => {
    const { email, userId } = await account();
    const [a, other] = [await signIn(email), await signIn(email)];
    await sql`update session set expires_at = ${new Date(Date.now() + 27 * DAY).toISOString()} where id = ${other.session.sessionId}`;
    const held = await holdRow(sql, "session", other.session.sessionId);
    const changing = change(a, FIRST);
    await untilBlockedBy(sql, held.pid, 1);
    const refresh = renew(other.headers);
    await untilBlockedBy(sql, held.pid, 2);
    await held.release();

    expect(await changing).toEqual({ ok: true });
    expect(await refresh).toBeNull();
    expect(await sessionOf(other.headers)).toBeNull();
    expect(await tokens(userId)).toHaveLength(1);
  });

  it("T7: a session that was logged out while its change was verifying changes nothing", async () => {
    const { email, userId } = await account();
    const [a, b] = [await signIn(email), await signIn(email)];
    const parked = parkVerify(await password());
    const late = change(a, FIRST);
    await parked.reached;
    await sessions.logOutOtherDevices(b.headers);
    parked.release();

    expect(await late).toEqual(ENDED);
    expect(await isActive(userId, OLD)).toBe(true);
    expect(await tokens(userId)).toEqual([b.token]);
  });
});

describe("a password change is one transaction", () => {
  it.each(["account", "session"] as const)("T6: a connection lost at the %s row leaves the old password and every session", async (table) => {
    const { email, userId } = await account();
    const [a, other] = [await signIn(email), await signIn(email)];
    const before = await tokens(userId);
    const hash = await hashOf(userId);
    const [row] = await sql<{ id: string }[]>`select id from account where user_id = ${userId}`;
    const held = await holdRow(sql, table, table === "account" ? row!.id : other.session.sessionId);
    const changing = change(a, FIRST).then(
      () => "finished",
      () => "failed",
    );
    const [pid] = await untilBlockedBy(sql, held.pid, 1);
    await sql`select pg_terminate_backend(${pid!}::int)`;

    expect(await changing).toBe("failed");
    await held.release();
    expect(await hashOf(userId)).toBe(hash);
    expect(await tokens(userId)).toEqual(before);
  });

  it("T11: the password is verified and hashed before the transaction opens", async () => {
    const { email } = await account();
    const a = await signIn(email);
    const transaction = vi.spyOn(getDb(), "transaction");
    const ctx = await password();
    const { verify, hash } = ctx;
    const opened: Record<string, number> = {};
    vi.spyOn(ctx, "verify").mockImplementation(async (data) => {
      const ok = await verify(data);
      opened.verify = transaction.mock.calls.length;
      return ok;
    });
    vi.spyOn(ctx, "hash").mockImplementation(async (plain) => {
      const hashed = await hash(plain);
      opened.hash = transaction.mock.calls.length;
      return hashed;
    });

    expect(await change(a, FIRST)).toEqual({ ok: true });
    expect(opened).toEqual({ verify: 0, hash: 0 });
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});

describe("changePasswordAction", () => {
  it("T9: a superseded change answers like one sent after its session ended", async () => {
    const { email, userId } = await account();
    const [a, b] = [await signIn(email), await signIn(email)];
    const submit = () => answer(changePasswordAction(undefined, formOf({ currentPassword: OLD, newPassword: SECOND, confirmPassword: SECOND })));
    request.headers = b.headers;
    const parked = parkVerify(await password());
    const late = submit();
    await parked.reached;
    expect(await change(a, FIRST)).toEqual({ ok: true });
    parked.release();

    const superseded = await late;
    expect(superseded).toEqual(LOGIN_PAGE);
    expect(superseded).toEqual(await submit());
    expect(request.cookieWrites).toEqual([]);
    expect(await isActive(userId, FIRST)).toBe(true);
  });
});

describe("T12: what the endpoint relies on in better-auth", () => {
  it("sessions are never cached outside the session table", async () => {
    const options: BetterAuthOptions = (await getAuth().$context).options;
    const why = "a cached session outlives its row: see src/server/auth-password.ts";
    expect(options.session?.cookieCache, why).toBeUndefined();
    expect(options.secondaryStorage, why).toBeUndefined();
  });

  it.each(["http://localhost:3397", "https://hourglass.example.test"])("the new cookie matches the library's own and works, served at %s", async (url) => {
    vi.stubEnv("BETTER_AUTH_URL", url);
    vi.resetModules();
    const auth = (await import("@/server/auth")).getAuth();
    vi.unstubAllEnvs();

    const signInHere = async () => {
      const { email } = await account();
      const res = await auth.api.signInEmail({ body: { email, password: OLD }, returnHeaders: true });
      return cookieHeader(res.headers.getSetCookie());
    };
    const [ours, theirs] = [await signInHere(), await signInHere()];
    const body = { currentPassword: OLD, newPassword: FIRST };
    const own = await auth.api.replacePassword({ body, headers: ours, returnHeaders: true });
    const library = await auth.api.changePassword({ body: { ...body, revokeOtherSessions: true }, headers: theirs, returnHeaders: true });

    const shape = (h: Headers) => h.getSetCookie().map((c) => c.replace(/=[^;]*/, "=<value>"));
    expect(shape(own.headers)).toHaveLength(1);
    expect(shape(own.headers)).toEqual(shape(library.headers));
    expect(shape(own.headers)[0]!.startsWith("__Secure-")).toBe(url.startsWith("https"));
    expect(await auth.api.getSession({ headers: cookieHeader(own.headers.getSetCookie()) })).not.toBeNull();
    expect(await auth.api.getSession({ headers: ours }).catch(() => null)).toBeNull();
  });
});
