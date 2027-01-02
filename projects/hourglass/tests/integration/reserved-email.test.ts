import { count, eq, like, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { createInvite } from "@/server/invites";
import type { TeamContext } from "@/server/members";
import { createWorkspace } from "@/server/workspaces";

// better-auth's nextCookies() imports next/headers itself and quietly does nothing outside a request, so nothing here
// asserts on the cookie store.
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {}, getAll: () => [], has: () => false }),
}));

const sql = postgres(inject("databaseUrl"), { max: 2, onnotice: () => {} });
const db = drizzle(sql, { schema });

let registerAccount: typeof import("@/server/signup").registerAccount;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.BETTER_AUTH_SECRET = "reserved-email-test-secret-0123456789";
  process.env.BETTER_AUTH_URL = "http://localhost:3399";
  ({ registerAccount } = await import("@/server/signup"));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await sql.end();
});

const rand = () => crypto.randomUUID().slice(0, 8);

function signUp(email: string, workspaceName: string | null) {
  return registerAccount({ name: "Tester", email, password: "correct horse battery", timezone: "UTC", workspaceName });
}

async function rowsFor(prefix: string, workspaceName: string) {
  const pattern = `${prefix.toLowerCase()}@%`;
  const [users] = await db.select({ n: count() }).from(schema.user).where(like(dsql`lower(${schema.user.email})`, pattern));
  const [accounts] = await db
    .select({ n: count() })
    .from(schema.account)
    .innerJoin(schema.user, eq(schema.user.id, schema.account.userId))
    .where(like(dsql`lower(${schema.user.email})`, pattern));
  const [spaces] = await db.select({ n: count() }).from(schema.workspaces).where(eq(schema.workspaces.name, workspaceName));
  return { users: users?.n, accounts: accounts?.n, workspaces: spaces?.n };
}

describe("sign-up in production", () => {
  it.each([
    ["a persona address", (r: string) => `breaker-${r}@sandbox.hourglass.test`],
    ["upper case", (r: string) => `X-${r}@Y.TEST`],
    ["a trailing dot", (r: string) => `p-${r}@sandbox.hourglass.test.`],
    ["fullwidth letters", (r: string) => `p-${r}@ｓａｎｄｂｏｘ.ｔｅｓｔ`],
    ["a trailing dot on an ordinary domain", (r: string) => `p-${r}@x.com.`],
  ])("refuses %s and writes nothing", async (_label, make) => {
    vi.stubEnv("APP_ENV", "production");
    const r = rand();
    const email = make(r);
    const prefix = email.slice(0, email.indexOf("@"));
    const result = await signUp(email, `Refused ${r}`);
    expect(result).toEqual({ ok: false });
    expect(await rowsFor(prefix, `Refused ${r}`)).toEqual({ users: 0, accounts: 0, workspaces: 0 });
  });

  it("refuses when APP_ENV is unset (fail closed)", async () => {
    vi.stubEnv("APP_ENV", undefined);
    const r = rand();
    expect(await signUp(`unset-${r}@sandbox.hourglass.test`, `Unset ${r}`)).toEqual({ ok: false });
    expect(await rowsFor(`unset-${r}`, `Unset ${r}`)).toEqual({ users: 0, accounts: 0, workspaces: 0 });
  });

  it("still accepts an ordinary address", async () => {
    vi.stubEnv("APP_ENV", "production");
    const r = rand();
    expect(await signUp(`ok-${r}@example.com`, `Ok ${r}`)).toEqual({ ok: true });
    expect(await rowsFor(`ok-${r}`, `Ok ${r}`)).toEqual({ users: 1, accounts: 1, workspaces: 1 });
  });
});

describe.each(["testing", "development"])("sign-up and invite under APP_ENV=%s", (env) => {
  it("accepts a .test address", async () => {
    vi.stubEnv("APP_ENV", env);
    const r = rand();
    expect(await signUp(`persona-${r}@sandbox.hourglass.test`, `Persona ${r}`)).toEqual({ ok: true });
    expect(await rowsFor(`persona-${r}`, `Persona ${r}`)).toEqual({ users: 1, accounts: 1, workspaces: 1 });
  });

  it("creates an invite for a .test address", async () => {
    vi.stubEnv("APP_ENV", env);
    const { ctx } = await owner();
    const email = `inv-${rand()}@sandbox.hourglass.test`;
    expect((await createInvite(db, ctx, email, "member")).ok).toBe(true);
    expect(await inviteRows(ctx.workspace.id)).toBe(1);
  });
});

describe("invites in production", () => {
  it("refuses a .test address with a trailing dot and creates no invite", async () => {
    vi.stubEnv("APP_ENV", "production");
    const { ctx } = await owner();
    const result = await createInvite(db, ctx, `p-${rand()}@sandbox.hourglass.test.`, "member");
    expect(result).toEqual({ ok: false, error: "Enter a valid email address." });
    expect(await inviteRows(ctx.workspace.id)).toBe(0);
  });

  it("still invites an ordinary address", async () => {
    vi.stubEnv("APP_ENV", "production");
    const { ctx } = await owner();
    expect((await createInvite(db, ctx, `ok-${rand()}@example.com`, "member")).ok).toBe(true);
    expect(await inviteRows(ctx.workspace.id)).toBe(1);
  });
});

async function owner(): Promise<{ ctx: TeamContext }> {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name: "Owner", email: `owner-${id.slice(0, 8)}@example.com` });
  const workspaceId = await createWorkspace(db, id, `Owner Co ${id.slice(0, 8)}`);
  return { ctx: { user: { id }, workspace: { id: workspaceId }, role: "owner" } };
}

async function inviteRows(workspaceId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(schema.workspaceInvites).where(eq(schema.workspaceInvites.workspaceId, workspaceId));
  return row?.n ?? 0;
}
