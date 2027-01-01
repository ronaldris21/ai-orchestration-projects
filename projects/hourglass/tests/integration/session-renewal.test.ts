// CLK-480: reading a session never renews it. POST /api/session/renew does, and it moves the end in the database and the
// browser's cookie together. It never brings back a session that is gone or over.
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, onTestFinished, vi } from "vitest";

const browser = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: browser.cookie }) }));

const ORIGIN = "http://localhost:3399";
const PASSWORD = "correct horse battery";
const DAY = 24 * 60 * 60 * 1000;

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
let getAuth: typeof import("@/server/auth").getAuth;
let context: typeof import("@/server/context");
let registerAccount: typeof import("@/server/signup").registerAccount;
let POST: typeof import("@/app/api/session/renew/route").POST;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.APP_ENV = "testing";
  process.env.BETTER_AUTH_SECRET = "session-renewal-test-secret-0123456789";
  process.env.BETTER_AUTH_URL = ORIGIN;
  ({ getAuth } = await import("@/server/auth"));
  context = await import("@/server/context");
  ({ registerAccount } = await import("@/server/signup"));
  ({ POST } = await import("@/app/api/session/renew/route"));
});
afterAll(() => sql.end());

/** A Set-Cookie line as its name, value and attributes (lower case). */
function parse(line: string) {
  const [pair, ...rest] = line.split("; ");
  const cut = pair!.indexOf("=");
  const attributes = Object.fromEntries(rest.map((a) => [a.split("=")[0]!.toLowerCase(), a.split("=")[1] ?? true]));
  return { name: pair!.slice(0, cut), value: pair!.slice(cut + 1), attributes };
}
type Row = { id: string; token: string; expires_at: Date; created_at: Date; updated_at: Date };

/** A person who logs in with this browser. */
async function loggedIn() {
  const email = `renew-${crypto.randomUUID()}@example.test`;
  expect((await registerAccount({ name: "Tester", email, password: PASSWORD, timezone: "UTC", workspaceName: "Space" })).ok).toBe(true);
  const [u] = await sql<{ id: string }[]>`select id from "user" where email = ${email}`;
  const userId = u!.id;
  onTestFinished(async () => void (await sql`delete from "user" where id = ${userId}`));
  await sql`delete from session where user_id = ${userId}`;
  const { headers } = await getAuth().api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true });
  const loginCookie = parse(headers.getSetCookie().find((c) => c.includes("session_token"))!);
  browser.cookie = `${loginCookie.name}=${loginCookie.value}`;
  const rows = () => sql<Row[]>`select id, token, expires_at, created_at, updated_at from session where user_id = ${userId}`;
  return {
    loginCookie,
    rows,
    row: async () => (await rows())[0]!,
    /** As if the login and its last renewal were `days` older. */
    age: (days: number) => sql`update session set expires_at = expires_at - make_interval(days => ${days}), created_at = created_at - make_interval(days => ${days}), updated_at = updated_at - make_interval(days => ${days}) where user_id = ${userId}`,
  };
}

const renew = (origin: string | null = ORIGIN) =>
  POST(new Request(`${ORIGIN}/api/session/renew`, { method: "POST", headers: { cookie: browser.cookie, ...(origin && { origin }) } }));

async function expectRefused(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.getSetCookie()).toEqual([]);
  expect(response.headers.get("cache-control")).toBe("no-store");
}

describe("reading a session", () => {
  it("never moves its end, however long ago it was renewed", async () => {
    const me = await loggedIn();
    await me.age(2);
    const before = await me.row();
    expect(await context.getSession()).not.toBeNull();
    expect(await context.getSessionRenewal()).toEqual({ renewInMs: 0 });
    expect(await me.row()).toEqual(before);
  });

  it("says when the next renewal is due", async () => {
    await loggedIn();
    const renewal = await context.getSessionRenewal();
    expect(renewal!.renewInMs).toBeGreaterThan(DAY - 60_000);
    expect(renewal!.renewInMs).toBeLessThanOrEqual(DAY);
  });

  it("has no renewal to offer without a session", async () => {
    browser.cookie = "";
    expect(await context.getSessionRenewal()).toBeNull();
  });
});

describe("POST /api/session/renew", () => {
  it("moves the row and the cookie to the same new end, and nothing else", async () => {
    const me = await loggedIn();
    await me.age(2);
    const before = await me.row();
    const response = await renew();
    const answered = Date.now();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as { renewInMs: number };
    expect(body.renewInMs).toBeGreaterThan(DAY - 60_000);

    const after = await me.row();
    expect(Math.abs(after.expires_at.getTime() - (answered + 30 * DAY))).toBeLessThan(10_000);
    expect({ id: after.id, token: after.token, created_at: after.created_at }).toEqual({ id: before.id, token: before.token, created_at: before.created_at });

    const cookies = response.headers.getSetCookie().map(parse);
    expect(cookies, "the login's own cookie again: same name, value, flags and 30 days").toEqual([me.loginCookie]);
    expect(cookies[0]!.attributes).toMatchObject({ "max-age": String((30 * DAY) / 1000), httponly: true, samesite: "Lax", path: "/" });
  });

  it("writes nothing and sends no cookie when the session was renewed less than a day ago", async () => {
    const me = await loggedIn();
    await me.age(2);
    await renew();
    const renewed = await me.row();
    const again = await renew();
    expect(again.status).toBe(200);
    expect(((await again.json()) as { renewInMs: number }).renewInMs).toBeGreaterThan(DAY - 60_000);
    expect(again.headers.getSetCookie()).toEqual([]);
    expect(await me.row()).toEqual(renewed);
  });

  it.each([["another site", "https://evil.example"], ["another port of this host", "http://localhost:3398"], ["no origin at all", null]])("refuses %s before it looks at the session", async (_who, origin) => {
    const me = await loggedIn();
    await me.age(2);
    const before = await me.row();
    await expectRefused(await renew(origin), 403);
    expect(await me.row()).toEqual(before);
  });

  it("refuses a browser without a session", async () => {
    browser.cookie = "";
    await expectRefused(await renew(), 401);
  });

  it("does not bring back a session that ended by itself", async () => {
    const me = await loggedIn();
    await me.age(31);
    const before = await me.row();
    await expectRefused(await renew(), 401);
    expect(await me.rows()).toEqual([before]);
  });

  it("does not bring back a session that was logged out", async () => {
    const me = await loggedIn();
    await me.age(2);
    const cookie = browser.cookie;
    await getAuth().api.signOut({ headers: new Headers({ cookie }) });
    await expectRefused(await renew(), 401);
    expect(await me.rows()).toEqual([]);
  });

  it("does not renew a session that a password change closed, and leaves the new one alone", async () => {
    const me = await loggedIn();
    await me.age(2);
    const { outcome } = await getAuth().api.replacePassword({ body: { currentPassword: PASSWORD, newPassword: "a brand new passphrase" }, headers: new Headers({ cookie: browser.cookie }) });
    expect(outcome).toBe("changed");
    const open = await me.rows();
    await expectRefused(await renew(), 401);
    expect(await me.rows()).toEqual(open);
  });

  it("does not bring back a session that is ended between the check and the renewal", async () => {
    const me = await loggedIn();
    await me.age(2);
    const { internalAdapter } = await getAuth().$context;
    const update = internalAdapter.updateSession;
    const spy = vi.spyOn(internalAdapter, "updateSession").mockImplementation(async (token, data) => {
      await sql`delete from session where token = ${token}`;
      return update(token, data);
    });
    onTestFinished(() => spy.mockRestore());
    await expectRefused(await renew(), 401);
    expect(spy).toHaveBeenCalledOnce();
    expect(await me.rows()).toEqual([]);
  });
});
