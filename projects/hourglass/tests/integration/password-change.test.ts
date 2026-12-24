import { createHash } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import * as schema from "@/db/schema";
import type { Session } from "@/server/context";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {}, getAll: () => [], has: () => false }),
}));

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

let registerAccount: typeof import("@/server/signup").registerAccount;
let getAuth: typeof import("@/server/auth").getAuth;
let sessions: typeof import("@/server/sessions");
let createLoginGuard: typeof import("@/server/rate-limit").createLoginGuard;
let createAttemptCeiling: typeof import("@/server/rate-limit").createAttemptCeiling;
let checkLogin: typeof import("@/server/rate-limit").checkLogin;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.APP_ENV = "testing";
  process.env.BETTER_AUTH_SECRET = "password-change-test-secret-0123456789";
  process.env.BETTER_AUTH_URL = "http://localhost:3399";
  ({ registerAccount } = await import("@/server/signup"));
  ({ getAuth } = await import("@/server/auth"));
  sessions = await import("@/server/sessions");
  ({ createLoginGuard, createAttemptCeiling, checkLogin } = await import("@/server/rate-limit"));
});

afterAll(async () => {
  await sql.end();
});

const OLD = "correct horse battery";
const NEW = "a brand new passphrase";
const SEC = 1_000;
const DAY = 24 * 60 * 60 * SEC;
// Far past every other test file's clock (login-ceiling.test.ts starts in 2030), and with the sweep off: a guard that
// sweeps at a later `now` deletes other files' still-live rows from the shared database.
let t0 = Date.UTC(2100, 0, 1);
const quietGuard = () => createLoginGuard({ ceiling: { ...createAttemptCeiling(), sweepSoon: () => {} } });
let counter = 0;
const fresh = () => `pw-${process.pid}-${counter++}@example.test`;
const acctKey = (email: string) => createHash("sha256").update(`acct\0${email}`).digest("base64url");

type Device = { headers: Headers; session: Session };

async function account(email: string) {
  const made = await registerAccount({ name: "Tester", email, password: OLD, timezone: "UTC", workspaceName: "Space" });
  expect(made.ok).toBe(true);
  const [u] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
  await sql`delete from session where user_id = ${u!.id}`;
  return u!.id;
}

async function signIn(email: string, password = OLD): Promise<Device> {
  const res = await getAuth().api.signInEmail({ body: { email, password }, returnHeaders: true });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const headers = new Headers({ cookie });
  const got = await getAuth().api.getSession({ headers });
  if (!got) throw new Error("no session");
  const s = got.session as typeof got.session & { activeWorkspaceId?: string | null };
  return { headers, session: { user: { id: got.user.id, name: got.user.name, email: got.user.email, timezone: "UTC", prefs: DEFAULT_PREFERENCES }, sessionId: s.id, activeWorkspaceId: s.activeWorkspaceId ?? null } };
}

const tokens = async (userId: string) => (await db.select({ token: schema.session.token }).from(schema.session).where(eq(schema.session.userId, userId))).map((r) => r.token);
const attempts = async (email: string) => (await sql<{ attempts: number }[]>`select attempts from login_attempts where key = ${acctKey(email)}`)[0]?.attempts;
const canSignIn = (email: string, password: string) => getAuth().api.signInEmail({ body: { email, password } }).then(() => true, () => false);
const change = (d: Device, input: Partial<{ currentPassword: string; newPassword: string; confirmPassword: string }>, extra: Partial<import("@/server/sessions").PasswordChangeDeps> = {}) =>
  sessions.changeMyPassword(d.session, { currentPassword: OLD, newPassword: NEW, confirmPassword: NEW, ...input }, { headers: d.headers, ip: null, guard: quietGuard(), now: (t0 += 366 * DAY), ...extra });

describe("changeMyPassword", () => {
  it("I1: changes the password, leaves one fresh session that keeps the active workspace, ends the others", async () => {
    const email = fresh();
    const userId = await account(email);
    const a = await signIn(email);
    const b = await signIn(email);
    const workspace = crypto.randomUUID();
    await sql`update session set active_workspace_id = ${workspace} where id = ${a.session.sessionId}`;
    const before = await tokens(userId);
    expect(before).toHaveLength(2);

    const aSession = { ...a.session, activeWorkspaceId: workspace };
    const result = await sessions.changeMyPassword(aSession, { currentPassword: OLD, newPassword: NEW, confirmPassword: NEW }, { headers: a.headers, ip: null, guard: quietGuard(), now: (t0 += 366 * DAY) });

    expect(result).toEqual({ ok: true });
    const after = await db.select({ token: schema.session.token, ws: schema.session.activeWorkspaceId }).from(schema.session).where(eq(schema.session.userId, userId));
    expect(after).toHaveLength(1);
    expect(before).not.toContain(after[0]!.token);
    expect(after[0]!.ws).toBe(workspace);
    expect(await canSignIn(email, NEW)).toBe(true);
    expect(await canSignIn(email, OLD)).toBe(false);
    expect(await getAuth().api.getSession({ headers: b.headers })).toBeNull();
    expect(await getAuth().api.getSession({ headers: a.headers })).toBeNull();
  });

  it("I2: a wrong current password is refused, counted once and changes nothing", async () => {
    const email = fresh();
    const userId = await account(email);
    const a = await signIn(email);
    await signIn(email);
    const result = await change(a, { currentPassword: "not the password" });
    expect(result).toEqual({ ok: false, error: "wrong-current" });
    expect(await tokens(userId)).toHaveLength(2);
    expect(await canSignIn(email, OLD)).toBe(true);
    expect(await attempts(email)).toBe(1);
  });

  it("I3: the limiter covers password-change attempts, even with the correct password", async () => {
    const email = fresh();
    await account(email);
    const a = await signIn(email);
    const guard = quietGuard();
    const now = (t0 += 366 * DAY);
    for (let i = 0; i < 6; i++) expect(await change(a, { currentPassword: `wrong ${i}` }, { guard, now })).toEqual({ ok: false, error: "wrong-current" });
    const seventh = await change(a, {}, { guard, now });
    expect(seventh).toMatchObject({ ok: false, retryAfter: expect.any(Number) });
    expect((seventh as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
    expect(await canSignIn(email, OLD)).toBe(true);
    expect(await canSignIn(email, NEW)).toBe(false);
  });

  it("I4: failed logins and failed password changes share one budget", async () => {
    const email = fresh();
    await account(email);
    const a = await signIn(email);
    const guard = quietGuard();
    const now = (t0 += 366 * DAY);
    for (let i = 0; i < 6; i++) await guard.run(null, email, async () => false, now);
    expect(await change(a, {}, { guard, now })).toMatchObject({ ok: false, retryAfter: expect.any(Number) });
    expect(await canSignIn(email, NEW)).toBe(false);
  });

  it("I-guard: the password change shares the exported checkLogin budget", async () => {
    const email = fresh();
    await account(email);
    const a = await signIn(email);
    // Earlier than every other file's clock, so the real guard's sweep deletes no live row from the shared database.
    const now = Date.UTC(2000, 0, 1);
    for (let i = 0; i < 6; i++) await checkLogin.run(null, email, async () => false, now);
    const result = await sessions.changeMyPassword(a.session, { currentPassword: "wrong-pass-123", newPassword: NEW, confirmPassword: NEW }, { headers: a.headers, ip: null, now });
    expect(result).toEqual({ ok: false, retryAfter: 1 });
    expect(await canSignIn(email, OLD)).toBe(true);
  });

  it.each([
    ["mismatch", { confirmPassword: "something else entirely" }, "mismatch"],
    ["a short new password", { newPassword: "short77", confirmPassword: "short77" }, "invalid-new"],
    ["the same password", { newPassword: OLD, confirmPassword: OLD }, "same"],
    ["an empty current password", { currentPassword: "" }, "invalid-current"],
  ] as const)("I5: %s is refused before the limiter or any hash", async (_label, input, error) => {
    const email = fresh();
    await account(email);
    const a = await signIn(email);
    const guard = quietGuard();
    const run = vi.spyOn(guard, "run");
    expect(await change(a, input, { guard })).toEqual({ ok: false, error });
    expect(run).not.toHaveBeenCalled();
    expect(await attempts(email)).toBeUndefined();
  });
});

describe("logOutOtherDevices", () => {
  it("I6: leaves exactly the caller's session and touches nobody else's", async () => {
    const email = fresh();
    const userId = await account(email);
    const other = fresh();
    const otherId = await account(other);
    await signIn(other);
    const a = await signIn(email);
    await signIn(email);
    await signIn(email);
    const [ownBefore] = await db.select({ token: schema.session.token }).from(schema.session).where(eq(schema.session.id, a.session.sessionId));
    const otherBefore = await tokens(otherId);

    await sessions.logOutOtherDevices(a.headers);

    expect(await tokens(userId)).toEqual([ownBefore!.token]);
    expect(await tokens(otherId)).toEqual(otherBefore);
  });
});

describe("finishPasswordChange", () => {
  it("I7: deletes a session inserted after the change and leaves other users alone", async () => {
    const email = fresh();
    const userId = await account(email);
    const other = fresh();
    const otherId = await account(other);
    await signIn(other);
    const keep = await signIn(email);
    const [kept] = await db.select({ token: schema.session.token }).from(schema.session).where(eq(schema.session.id, keep.session.sessionId));
    await signIn(email);
    const workspace = crypto.randomUUID();

    const deleted = await sessions.finishPasswordChange({ userId, keepToken: kept!.token, activeWorkspaceId: workspace });

    expect(deleted).toBe(1);
    const rows = await db.select({ token: schema.session.token, ws: schema.session.activeWorkspaceId }).from(schema.session).where(eq(schema.session.userId, userId));
    expect(rows).toEqual([{ token: kept!.token, ws: workspace }]);
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(schema.session).where(eq(schema.session.userId, otherId));
    expect(n).toBe(1);
  });
});
