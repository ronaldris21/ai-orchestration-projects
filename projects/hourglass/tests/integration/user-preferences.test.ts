import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {}, has: () => false }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

const PASSWORD = "correct horse battery";
const DEFAULTS = { weekStart: "monday", dateFormat: "MM/DD/YYYY", timeFormat: "12h", durationFormat: "full" };
const CHOSEN = { weekStart: "sunday", dateFormat: "DD/MM/YYYY", timeFormat: "24h", durationFormat: "decimal" } as const;

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.APP_ENV = "testing";
  process.env.BETTER_AUTH_SECRET = "user-preferences-test-secret-0123456789";
  process.env.BETTER_AUTH_URL = "http://localhost:3399";
});
afterAll(async () => {
  await sql.end();
});

let counter = 0;
const fresh = () => `prefs-${process.pid}-${counter++}@example.test`;

async function storedPrefs(userId: string) {
  const [row] = await db
    .select({ weekStart: schema.user.weekStart, dateFormat: schema.user.dateFormat, timeFormat: schema.user.timeFormat, durationFormat: schema.user.durationFormat })
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  return row;
}

async function signedIn() {
  const { registerAccount } = await import("@/server/signup");
  const { getAuth } = await import("@/server/auth");
  const email = fresh();
  expect((await registerAccount({ name: "Tester", email, password: PASSWORD, timezone: "UTC", workspaceName: "Space" })).ok).toBe(true);
  const res = await getAuth().api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const headers = new Headers({ cookie });
  const [u] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
  return { id: u!.id, email, headers };
}

async function sessionOf(headers: Headers) {
  request.headers = headers;
  const { getSession } = await import("@/server/context");
  const session = await getSession();
  if (!session) throw new Error("no session");
  return session;
}

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const profileForm = { name: "Tester", timezone: "UTC", week_start: "saturday", date_format: "YYYY-MM-DD", time_format: "24h", duration_format: "compact" };

describe("user preferences", () => {
  it("a user row written without the new columns reads the defaults", async () => {
    const id = crypto.randomUUID();
    await sql`insert into "user" (id, name, email) values (${id}, 'Old app', ${fresh()})`;
    expect(await storedPrefs(id)).toEqual(DEFAULTS);
  });

  it("a new account gets the defaults, and the session carries them", async () => {
    const a = await signedIn();
    expect(await storedPrefs(a.id)).toEqual(DEFAULTS);
    expect((await sessionOf(a.headers)).user.prefs).toEqual(DEFAULTS);
  });

  it("belong to one user: A's change does not affect B", async () => {
    const { updateMyProfile } = await import("@/server/account");
    const a = await signedIn();
    const b = await signedIn();
    await updateMyProfile(await sessionOf(a.headers), { name: "Tester", timezone: "UTC", ...CHOSEN });
    expect(await storedPrefs(a.id)).toEqual(CHOSEN);
    expect(await storedPrefs(b.id)).toEqual(DEFAULTS);
    expect((await sessionOf(a.headers)).user.prefs).toEqual(CHOSEN);
    expect((await sessionOf(b.headers)).user.prefs).toEqual(DEFAULTS);
  });

  it("the profile action saves the four selects and ignores extra fields", async () => {
    const { updateProfile } = await import("@/app/(app)/actions");
    const a = await signedIn();
    request.headers = a.headers;
    expect(await updateProfile(undefined, form({ ...profileForm, email: "other@example.test", id: "someone-else" }))).toEqual({ ok: "Profile saved." });
    expect(await storedPrefs(a.id)).toEqual({ weekStart: "saturday", dateFormat: "YYYY-MM-DD", timeFormat: "24h", durationFormat: "compact" });
    expect((await sessionOf(a.headers)).user.email).toBe(a.email);
  });

  it("the profile action stores none of the fields outside the lists, under a column's name or a form's", async () => {
    const { updateProfile } = await import("@/app/(app)/actions");
    const a = await signedIn();
    request.headers = a.headers;
    const row = () => db.select().from(schema.user).where(eq(schema.user.id, a.id)).then(([r]) => r!);
    const before = await row();
    const unlisted = { durationFormat: "decimal", weekStart: "sunday", mustConfirmEmail: "true", must_confirm_email: "true", emailVerified: "true", image: "x", currency: "EUR" };
    expect(await updateProfile(undefined, form({ ...profileForm, ...unlisted }))).toEqual({ ok: "Profile saved." });
    const after = await row();
    expect({ ...after, updatedAt: before.updatedAt }).toEqual({ ...before, weekStart: "saturday", dateFormat: "YYYY-MM-DD", timeFormat: "24h", durationFormat: "compact" });
  });

  it.each([
    ["week_start", "friday"],
    ["date_format", "DD.MM.YYYY"],
    ["time_format", "25h"],
    ["duration_format", ""],
  ])("the profile action refuses %s=%s and writes nothing", async (field, value) => {
    const { updateProfile } = await import("@/app/(app)/actions");
    const a = await signedIn();
    request.headers = a.headers;
    expect(await updateProfile(undefined, form({ ...profileForm, name: "Renamed", [field]: value }))).toEqual({ error: "Pick a valid option for each preference." });
    expect(await storedPrefs(a.id)).toEqual(DEFAULTS);
    const [row] = await db.select({ name: schema.user.name }).from(schema.user).where(eq(schema.user.id, a.id));
    expect(row?.name).toBe("Tester");
  });
});
