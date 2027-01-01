import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "better-auth/crypto";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createThrowawayDb, MIGRATIONS_DIR, runMigrations, type ThrowawayDb } from "../../scripts/lib/db";

const jar = vi.hoisted(() => ({ set: [] as string[] }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: () => undefined,
    getAll: () => [],
    has: () => false,
    delete: () => {},
    set: (name: string) => void jar.set.push(name),
  }),
}));

/** The newest migration of the version that ran before accounts could be marked. */
const LAST_BEFORE = "0013_currency_changes";
const PASSWORD = "correct horse battery";

let database: ThrowawayDb;
let sql: postgres.Sql;
let getAuth: typeof import("@/server/auth").getAuth;
let logIn: typeof import("@/app/(auth)/actions").logIn;
let mayOpenSession: typeof import("@/server/email-proof").mayOpenSession;

function migrationsBefore(): string {
  const dir = mkdtempSync(join(tmpdir(), "hg-migrations-before-"));
  cpSync(MIGRATIONS_DIR, dir, { recursive: true });
  const file = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(file, "utf8")) as { entries: { tag: string }[] };
  const last = journal.entries.findIndex((e) => e.tag === LAST_BEFORE);
  if (last < 0) throw new Error(`no migration ${LAST_BEFORE}`);
  writeFileSync(file, JSON.stringify({ ...journal, entries: journal.entries.slice(0, last + 1) }));
  return dir;
}

/** An account as the previous version leaves it: it names no column that version didn't have. */
async function rowsFromBefore(email: string, emailVerified = false): Promise<string> {
  const id = randomUUID();
  await sql`insert into "user" (id, name, email, email_verified) values (${id}, 'Before', ${email}, ${emailVerified})`;
  await sql`insert into account (id, account_id, provider_id, user_id, password, updated_at)
    values (${randomUUID()}, ${id}, 'credential', ${id}, ${await hashPassword(PASSWORD)}, now())`;
  return id;
}

const EARLIER_TOKEN = "token-of-a-session-from-before";
const before = { form: "before-form@example.test", seeded: "before-seeded@example.test" };

beforeAll(async () => {
  database = await createThrowawayDb("ci");
  const earlier = migrationsBefore();
  try {
    await runMigrations(database.url, { migrationsFolder: earlier });
  } finally {
    rmSync(earlier, { recursive: true, force: true });
  }
  sql = postgres(database.url, { max: 2, onnotice: () => {} });
  const formUser = await rowsFromBefore(before.form);
  await rowsFromBefore(before.seeded, true);
  await sql`insert into session (id, token, user_id, expires_at, updated_at)
    values (${randomUUID()}, ${EARLIER_TOKEN}, ${formUser}, now() + interval '1 day', now())`;
  await runMigrations(database.url);

  process.env.DATABASE_URL = database.url;
  process.env.APP_ENV = "testing";
  process.env.BETTER_AUTH_SECRET = "email-proof-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = "http://localhost:3398";
  ({ getAuth } = await import("@/server/auth"));
  ({ logIn } = await import("@/app/(auth)/actions"));
  ({ mayOpenSession } = await import("@/server/email-proof"));
});

beforeEach(() => {
  jar.set.length = 0;
});

afterAll(async () => {
  await sql?.end();
  await database?.drop();
});

let counter = 0;
const fresh = () => `proof-${counter++}@example.test`;

async function signUp(email: string, extra: Record<string, unknown> = {}) {
  const body = { name: "Tester", email, password: PASSWORD, timezone: "UTC", ...extra };
  return getAuth().api.signUpEmail({ body, headers: new Headers() });
}

const flags = async (email: string) => {
  const [row] = await sql<{ must: boolean; verified: boolean }[]>`
    select must_confirm_email as must, email_verified as verified from "user" where email = ${email}`;
  return row;
};
const sessionsOf = async (email: string) =>
  (await sql`select s.id from session s join "user" u on u.id = s.user_id where u.email = ${email}`).length;

async function loginOutcome(email: string, password = PASSWORD) {
  const form = new FormData();
  form.set("email", email);
  form.set("password", password);
  try {
    return { state: await logIn(undefined, form) };
  } catch (err) {
    const digest = (err as { digest?: unknown } | null)?.digest;
    if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw err;
    return { redirect: digest.split(";")[2] ?? "" };
  }
}

/** A new account that is then marked as having to confirm, which nothing in the app does yet. */
async function marked(confirmed: boolean): Promise<string> {
  const email = fresh();
  await signUp(email);
  await sql`delete from session using "user" u where u.id = session.user_id and u.email = ${email}`;
  await sql`update "user" set must_confirm_email = true, email_verified = ${confirmed} where email = ${email}`;
  return email;
}

describe("nobody who could log in before is locked out", () => {
  it.each([
    ["signed up through the form", before.form, false],
    ["seeded with a confirmed address", before.seeded, true],
  ])("an account from before can still log in: %s", async (_name, email, verified) => {
    expect(await flags(email)).toEqual({ must: false, verified });
    expect(await loginOutcome(email)).toEqual({ redirect: "/tracker" });
  });

  it("a session from before still works, and does not carry the mark", async () => {
    const ctx = await getAuth().$context;
    const found = await ctx.internalAdapter.findSession(EARLIER_TOKEN);
    expect(found?.user.email).toBe(before.form);
    const res = await getAuth().api.signInEmail({ body: { email: before.form, password: PASSWORD }, returnHeaders: true });
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const got = await getAuth().api.getSession({ headers: new Headers({ cookie }) });
    expect(got?.user.email).toBe(before.form);
    expect(got?.user).not.toHaveProperty("mustConfirmEmail");
  });

  it("an account the previous version creates after the migration logs in", async () => {
    const email = fresh();
    await rowsFromBefore(email);
    expect(await flags(email)).toEqual({ must: false, verified: false });
    expect(await loginOutcome(email)).toEqual({ redirect: "/tracker" });
  });

  it("signing up marks nobody, whatever the request asks for", async () => {
    const email = fresh();
    const res = await signUp(email, { mustConfirmEmail: true });
    expect(res.token).toEqual(expect.any(String));
    expect(res.user).not.toHaveProperty("mustConfirmEmail");
    expect(await flags(email)).toEqual({ must: false, verified: false });
    expect(await sessionsOf(email)).toBe(1);
  });
});

describe("an account that must confirm its address", () => {
  it("gets no session until it has", async () => {
    const email = await marked(false);
    await expect(getAuth().api.signInEmail({ body: { email, password: PASSWORD } })).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    expect(await sessionsOf(email)).toBe(0);
  });

  it("with the right password reads like a wrong password, and gets no cookie", async () => {
    const email = await marked(false);
    const right = await loginOutcome(email);
    expect(right).toEqual({ state: { error: "Invalid email or password." } });
    expect(await loginOutcome(email, "not-the-password")).toEqual(right);
    expect(jar.set).toEqual([]);
    expect(await sessionsOf(email)).toBe(0);
  });

  it("logs in once it has confirmed", async () => {
    const email = await marked(true);
    expect(await loginOutcome(email)).toEqual({ redirect: "/tracker" });
    expect(await sessionsOf(email)).toBe(1);
  });

  it.each([
    [false, false, true],
    [false, true, true],
    [true, false, false],
    [true, true, true],
  ])("mayOpenSession: must confirm %s, confirmed %s -> %s", async (must, verified, allowed) => {
    const id = await rowsFromBefore(fresh(), verified);
    await sql`update "user" set must_confirm_email = ${must} where id = ${id}`;
    expect(await mayOpenSession(id)).toBe(allowed);
  });

  it("mayOpenSession refuses an id with no account", async () => {
    expect(await mayOpenSession(randomUUID())).toBe(false);
  });
});
