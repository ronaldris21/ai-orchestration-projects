// CLK-378: where the caller's own timer runs. It reads across workspaces, so it may show only their own timer, and a
// workspace's name only through their own membership.
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import type { Session } from "@/server/context";
import { createWorkspace } from "@/server/workspaces";

const caller = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock("@/server/context", () => ({
  getSession: async () => caller.session,
  getContext: async () => {
    throw new Error("this read asks for no workspace");
  },
}));

const { findMyTimerAction } = await import("@/app/(app)/tracker/actions");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { timeEntries, workspaceMembers } = schema;

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

async function person(name: string) {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name, email: `find-${id}@example.test` });
  return { id, acme: await createWorkspace(db, id, `${name} Acme`), beta: await createWorkspace(db, id, `${name} Beta`) };
}
type Person = Awaited<ReturnType<typeof person>>;

const session = (p: Person, activeWorkspaceId: string | null): Session => ({
  user: { id: p.id, name: "u", email: "u@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES },
  sessionId: "s",
  activeWorkspaceId,
});
const ask = (p: Person, active: string | null) => {
  caller.session = session(p, active);
  return findMyTimerAction();
};
const entry = async (p: Person, workspaceId: string, ended = false) => {
  const startedAt = new Date(Math.floor(Date.now() / 1000) * 1000 - 600_000);
  const end = ended ? { endedAt: new Date(startedAt.getTime() + 60_000), durationSeconds: 60 } : {};
  const [row] = await db.insert(timeEntries).values({ workspaceId, userId: p.id, description: "private words", startedAt, ...end }).returning();
  return row!.id;
};

let me: Person;
beforeEach(async () => {
  me = await person("Me");
});

describe("findMyTimer", () => {
  it("finds the timer from another workspace, names it, and says whether it runs where the person is now", async () => {
    const id = await entry(me, me.acme);
    expect(await ask(me, me.beta)).toEqual({ id, workspaceName: "Me Acme", here: false });
    expect(await ask(me, me.acme)).toEqual({ id, workspaceName: "Me Acme", here: true });
    // A session without a workspace acts in the oldest one, which is Acme.
    expect(await ask(me, null)).toEqual({ id, workspaceName: "Me Acme", here: true });
  });

  it("finds nothing once the timer has ended", async () => {
    await entry(me, me.acme, true);
    expect(await ask(me, me.beta)).toBeNull();
  });

  it("shows nothing of another person's timer, not even of one in a shared workspace", async () => {
    const other = await person("Other");
    await db.insert(workspaceMembers).values({ workspaceId: me.acme, userId: other.id, role: "member" });
    await entry(other, me.acme);
    expect(await ask(me, me.acme)).toBeNull();
    const mine = await entry(me, me.beta);
    expect(await ask(me, me.acme)).toEqual({ id: mine, workspaceName: "Me Beta", here: false });
  });

  it("gives no name for a workspace the person has left, also while others are still in it", async () => {
    const other = await person("Other");
    await db.insert(workspaceMembers).values({ workspaceId: me.acme, userId: other.id, role: "owner" });
    const id = await entry(me, me.acme);
    await db.delete(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, me.acme), eq(workspaceMembers.userId, me.id)));
    for (const active of [me.beta, me.acme]) expect(await ask(me, active)).toEqual({ id, workspaceName: null, here: false });
  });

  it("sends a signed-out caller to log in", async () => {
    caller.session = null;
    await expect(findMyTimerAction()).rejects.toMatchObject({ digest: expect.stringContaining("/login") as string });
  });
});
