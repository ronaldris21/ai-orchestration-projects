// CLK-400: logging in again opens the workspace the person last used, as long as they are still a member of it. The
// browser remembers it per person; these run the real login action against a browser's cookie jar.
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { Session } from "@/server/context";

type Written = { name: string; value: string; options: Record<string, unknown> };
const browser = vi.hoisted(() => ({ cookies: new Map<string, string>(), written: [] as Written[] }));

vi.mock("next/headers", () => {
  const read = (name: string) => {
    const value = browser.cookies.get(name);
    return value === undefined ? undefined : { name, value };
  };
  return {
    headers: async () => new Headers(),
    cookies: async () => ({
      get: read,
      has: (name: string) => browser.cookies.has(name),
      getAll: () => [...browser.cookies].map(([name, value]) => ({ name, value })),
      set: (name: string, value: string, options: Record<string, unknown> = {}) => {
        browser.cookies.set(name, value);
        browser.written.push({ name, value, options });
      },
      delete: (cookie: string | { name: string }) => void browser.cookies.delete(typeof cookie === "string" ? cookie : cookie.name),
    }),
  };
});

const client = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(client, { schema });

const REMEMBERED = "hourglass-testing.last_workspace";
const PASSWORD = "correct horse battery";

let registerAccount: typeof import("@/server/signup").registerAccount;
let getAuth: typeof import("@/server/auth").getAuth;
let account: typeof import("@/server/account");
let workspaces: typeof import("@/server/workspaces");
let members: typeof import("@/server/members");
let logIn: typeof import("@/app/(auth)/actions").logIn;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.APP_ENV = "testing";
  process.env.BETTER_AUTH_SECRET = "last-workspace-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = "http://localhost:3397";
  ({ registerAccount } = await import("@/server/signup"));
  ({ getAuth } = await import("@/server/auth"));
  account = await import("@/server/account");
  workspaces = await import("@/server/workspaces");
  members = await import("@/server/members");
  ({ logIn } = await import("@/app/(auth)/actions"));
});

beforeEach(() => {
  browser.cookies.clear();
  browser.written.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await client.end();
});

type Person = { id: string; email: string; first: string };
let counter = 0;

/** A new account in its own first workspace, with no session. */
async function person(): Promise<Person> {
  const email = `last-workspace-${process.pid}-${counter++}@example.test`;
  const made = await registerAccount({ name: "Tester", email, password: PASSWORD, timezone: "UTC", workspaceName: "First" });
  expect(made.ok).toBe(true);
  const [u] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
  await endSessions(u!.id);
  const [first] = await workspaces.listMemberships(db, u!.id);
  browser.cookies.clear();
  browser.written.length = 0;
  return { id: u!.id, email, first: first!.workspace.id };
}

async function endSessions(userId: string) {
  await db.delete(schema.session).where(eq(schema.session.userId, userId));
}

const sessionsOf = (userId: string) =>
  db.select({ id: schema.session.id, activeWorkspaceId: schema.session.activeWorkspaceId }).from(schema.session).where(eq(schema.session.userId, userId));

/** A workspace owned by someone else that `who` joins after their own. */
async function joins(who: Person, workspaceId: string) {
  await db.insert(schema.workspaceMembers).values({ workspaceId, userId: who.id, role: "member" });
}

async function secondWorkspace(who: Person, name = "Second"): Promise<string> {
  return workspaces.createWorkspace(db, who.id, name);
}

/** Next's redirect() throws an error whose digest names the target. */
async function logsIn(who: Person, password = PASSWORD) {
  const form = new FormData();
  form.set("email", who.email);
  form.set("password", password);
  try {
    return { error: (await logIn(undefined, form))?.error, to: undefined };
  } catch (e) {
    const digest = (e as { digest?: unknown }).digest;
    if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw e;
    return { error: undefined, to: digest.split(";")[2] };
  }
}

/** Logs in, and answers with the new session as the server sees it. */
async function session(who: Person): Promise<Session> {
  expect(await logsIn(who)).toEqual({ error: undefined, to: "/tracker" });
  const [row, ...others] = await sessionsOf(who.id);
  expect(others).toEqual([]);
  const user = { id: who.id, name: "Tester", email: who.email } as Session["user"];
  return { user, sessionId: row!.id, activeWorkspaceId: row!.activeWorkspaceId };
}

/** The session ends (its row goes with it) and the person logs in again in the same browser. */
async function comesBack(who: Person): Promise<string | null> {
  await endSessions(who.id);
  return (await session(who)).activeWorkspaceId;
}

describe("logging in again opens the workspace last used", () => {
  it("after switching to it", async () => {
    const ann = await person();
    const second = await secondWorkspace(ann);
    expect(await account.switchActiveWorkspace(await session(ann), second)).toBe(true);

    expect(await comesBack(ann)).toBe(second);
  });

  it("after creating it", async () => {
    const ann = await person();
    const made = await account.createWorkspaceForSession(await session(ann), "Made here");

    expect(await comesBack(ann)).toBe(made);
  });

  it("after joining it by invite", async () => {
    const ann = await person();
    const owner = await person();
    const sender = { user: { id: owner.id }, workspace: { id: owner.first }, role: "owner" } as Parameters<typeof members.createInvite>[1];
    const invite = await members.createInvite(db, sender, ann.email, "member");
    if (!invite.ok) throw new Error(invite.error);
    expect((await account.acceptInviteForSession(await session(ann), invite.value.token)).ok).toBe(true);

    expect(await comesBack(ann)).toBe(owner.first);
  });

  it("not on a switch that was refused", async () => {
    const ann = await person();
    const stranger = await person();
    expect(await account.switchActiveWorkspace(await session(ann), stranger.first)).toBe(false);

    expect(await comesBack(ann)).toBeNull();
  });

  it("remembers it in a cookie scripts can't read, renewed by the login that uses it", async () => {
    const ann = await person();
    const second = await secondWorkspace(ann);
    await account.switchActiveWorkspace(await session(ann), second);
    browser.written.length = 0;

    await comesBack(ann);

    const renewed = browser.written.filter((c) => c.name === REMEMBERED);
    expect(renewed).toEqual([
      { name: REMEMBERED, value: `${ann.id}=${second}`, options: { httpOnly: true, sameSite: "lax", path: "/", secure: false, maxAge: 400 * 24 * 60 * 60 } },
    ]);
  });
});

describe("a workspace the person is not in is never opened", () => {
  it("after they left or were removed, the first one opens as before", async () => {
    const ann = await person();
    const owner = await person();
    await joins(ann, owner.first);
    await account.switchActiveWorkspace(await session(ann), owner.first);
    const { workspaceId, userId } = schema.workspaceMembers;
    await db.delete(schema.workspaceMembers).where(and(eq(workspaceId, owner.first), eq(userId, ann.id)));

    const active = await comesBack(ann);

    expect(active).toBeNull();
    expect((await workspaces.resolveMembership(db, ann.id, active))?.workspace.id).toBe(ann.first);
  });

  it("on a shared computer each person gets their own, also when both are members of it", async () => {
    const owner = await person();
    const ann = await person();
    const ben = await person();
    await joins(ann, owner.first);
    await joins(ben, owner.first);
    await account.switchActiveWorkspace(await session(ann), owner.first);

    expect((await session(ben)).activeWorkspaceId).toBeNull();
    expect(await comesBack(ann)).toBe(owner.first);
  });

  it("an edited cookie picks among the person's own workspaces only", async () => {
    const ann = await person();
    const stranger = await person();
    browser.cookies.set(REMEMBERED, `${ann.id}=${stranger.first}`);

    expect((await session(ann)).activeWorkspaceId).toBeNull();
  });
});

describe("login itself is unharmed", () => {
  it("still succeeds when the remembered workspace can't be opened", async () => {
    const ann = await person();
    const second = await secondWorkspace(ann);
    await account.switchActiveWorkspace(await session(ann), second);
    await endSessions(ann.id);
    const name = `refuse_${ann.id.replaceAll("-", "")}`;
    await client.unsafe(`create function ${name}() returns trigger language plpgsql as $$ begin raise exception 'forced'; end $$`);
    await client.unsafe(`create trigger ${name} before update on session for each row when (old.user_id = '${ann.id}') execute function ${name}()`);
    try {
      expect((await session(ann)).activeWorkspaceId).toBeNull();
    } finally {
      await client.unsafe(`drop trigger ${name} on session`);
      await client.unsafe(`drop function ${name}()`);
    }
  });

  it("a wrong password writes nothing", async () => {
    const ann = await person();

    expect(await logsIn(ann, "not-the-password")).toEqual({ error: "Invalid email or password.", to: undefined });

    expect(browser.written).toEqual([]);
    expect(await sessionsOf(ann.id)).toEqual([]);
  });

  it("a login revoked by a password change leaves no session and no renewed memory", async () => {
    const ann = await person();
    const second = await secondWorkspace(ann);
    await account.switchActiveWorkspace(await session(ann), second);
    await endSessions(ann.id);
    browser.written.length = 0;
    const real = getAuth().api.signInEmail;
    vi.spyOn(getAuth().api, "signInEmail").mockImplementation((async (input: Parameters<typeof real>[0]) => {
      const answer = await real(input);
      await client`update account set updated_at = updated_at + interval '1 second' where user_id = ${ann.id}`;
      return answer;
    }) as typeof real);

    expect(await logsIn(ann)).toEqual({ error: "Invalid email or password.", to: undefined });

    expect(await sessionsOf(ann.id)).toEqual([]);
    expect(browser.written.filter((c) => c.name === REMEMBERED)).toEqual([]);
  });
});
