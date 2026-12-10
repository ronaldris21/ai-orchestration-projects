// CLK-184: createEntry asks before it saves an entry that overlaps the caller's own entries or starts in the future.
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { Context } from "@/server/context";
import { createWorkspace, resolveMembership } from "@/server/workspaces";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));
const te = await import("@/server/time-entries");
const copy = await import("@/server/entry-copy");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { timeEntries } = schema;

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

async function makeUser(label: string) {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name: label, email: `${label}-${id.slice(0, 8)}@example.test` });
  return id;
}

async function actAs(userId: string, workspaceId: string) {
  const m = await resolveMembership(db, userId, workspaceId);
  if (!m) throw new Error("not a member");
  current.ctx = { user: { id: userId, name: "t", email: "t@example.test", timezone: "UTC" }, workspace: m.workspace, role: m.role, sessionId: "s" };
}

async function seed(workspaceId: string, userId: string, startedAt: string, endedAt: string | null) {
  const s = new Date(startedAt);
  const e = endedAt ? new Date(endedAt) : null;
  await db.insert(timeEntries).values({ workspaceId, userId, startedAt: s, endedAt: e, durationSeconds: e ? (e.getTime() - s.getTime()) / 1000 : null });
}

async function count(workspaceId: string, userId: string) {
  return (await db.select().from(timeEntries).where(and(eq(timeEntries.workspaceId, workspaceId), eq(timeEntries.userId, userId)))).length;
}

const add = (startAt: string, endAt: string, confirmed?: boolean) => te.createEntry({ description: "new", startAt, endAt, ...(confirmed === undefined ? {} : { confirmed }) });

describe("createEntry asks before saving an overlap", () => {
  it("returns the overlap and saves nothing; a confirmed add saves", async () => {
    const u = await makeUser("ov");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, "2026-12-01T08:00:00Z", "2026-12-01T12:00:00Z");
    await seed(ws, u, "2026-12-01T13:00:00Z", "2026-12-01T17:55:00Z");
    await seed(ws, u, "2026-12-01T20:00:00Z", "2026-12-01T21:00:00Z");

    const r = await add("2026-12-01T06:00:00Z", "2026-12-01T19:00:00Z");
    expect(r).toMatchObject({
      ok: false,
      code: "confirm",
      concerns: { future: false, overlap: { count: 2, from: new Date("2026-12-01T08:00:00Z"), to: new Date("2026-12-01T17:55:00Z") } },
    });
    expect(await count(ws, u)).toBe(3);

    const confirmed = await add("2026-12-01T06:00:00Z", "2026-12-01T19:00:00Z", true);
    expect(confirmed).toMatchObject({ ok: true });
    expect(await count(ws, u)).toBe(4);
  });

  it("an entry that only touches another saves at once", async () => {
    const u = await makeUser("touch");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, "2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z");
    expect(await add("2026-12-01T10:00:00Z", "2026-12-01T11:00:00Z")).toMatchObject({ ok: true });
    expect(await add("2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z")).toMatchObject({ ok: true });
  });

  it("ignores other users' entries and the same user's entries in another workspace", async () => {
    const me = await makeUser("me");
    const other = await makeUser("other");
    const ws = await createWorkspace(db, me, "Mine");
    const elsewhere = await createWorkspace(db, me, "Elsewhere");
    await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: other, role: "member" });
    await seed(ws, other, "2026-12-01T09:00:00Z", "2026-12-01T17:00:00Z");
    await seed(elsewhere, me, "2026-12-01T09:00:00Z", "2026-12-01T17:00:00Z");
    await actAs(me, ws);
    expect(await add("2026-12-01T10:00:00Z", "2026-12-01T11:00:00Z")).toMatchObject({ ok: true });
  });

  it("an owner is checked against their own entries only, not their team's", async () => {
    const owner = await makeUser("owner");
    const member = await makeUser("member");
    const ws = await createWorkspace(db, owner, "W");
    await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: member, role: "member" });
    await seed(ws, member, "2026-12-01T09:00:00Z", "2026-12-01T17:00:00Z");
    await actAs(owner, ws);
    expect(await add("2026-12-01T10:00:00Z", "2026-12-01T11:00:00Z")).toMatchObject({ ok: true });
  });

  it("a running timer overlaps until now", async () => {
    const u = await makeUser("run");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const started = new Date(Date.now() - 3 * 3_600_000);
    await seed(ws, u, started.toISOString(), null);
    const r = await add(new Date(started.getTime() - 3_600_000).toISOString(), new Date(started.getTime() + 3_600_000).toISOString());
    expect(r).toMatchObject({ ok: false, code: "confirm", concerns: { overlap: { count: 1 } } });
  });

  it("finds an overlap with an entry that began up to 999 hours before the new one", async () => {
    const u = await makeUser("long");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, "2026-11-01T00:00:00Z", "2026-12-01T12:00:00Z");
    expect(await add("2026-12-01T10:00:00Z", "2026-12-01T13:00:00Z")).toMatchObject({ ok: false, code: "confirm", concerns: { overlap: { count: 1 } } });
  });
});

describe("createEntry asks before saving a start in the future", () => {
  it("asks once, then a confirmed add saves", async () => {
    const u = await makeUser("future");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const start = new Date(Date.now() + 2 * 3_600_000);
    const end = new Date(start.getTime() + 3_600_000);
    expect(await add(start.toISOString(), end.toISOString())).toMatchObject({ ok: false, code: "confirm", concerns: { future: true, overlap: null } });
    expect(await count(ws, u)).toBe(0);
    expect(await add(start.toISOString(), end.toISOString(), true)).toMatchObject({ ok: true });
    expect(await count(ws, u)).toBe(1);
  });

  it("reports both concerns together", async () => {
    const u = await makeUser("both");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const start = new Date(Date.now() + 2 * 3_600_000);
    await seed(ws, u, start.toISOString(), new Date(start.getTime() + 3_600_000).toISOString());
    const r = await add(start.toISOString(), new Date(start.getTime() + 1_800_000).toISOString());
    expect(r).toMatchObject({ ok: false, code: "confirm", concerns: { future: true, overlap: { count: 1 } } });
  });

  it("a start in the past and an end in the future is not asked about", async () => {
    const u = await makeUser("endfuture");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    expect(await add(new Date(Date.now() - 3_600_000).toISOString(), new Date(Date.now() + 3_600_000).toISOString())).toMatchObject({ ok: true });
  });
});

describe("createEntry validation still comes first", () => {
  it("an invalid range is invalid, not a question", async () => {
    const u = await makeUser("inv");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    expect(await add("2026-12-01T10:00:00Z", "2026-12-01T09:00:00Z")).toMatchObject({ ok: false, code: "invalid" });
  });

  it("a project that doesn't exist is refused before any question is asked", async () => {
    const u = await makeUser("refs");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, "2026-12-01T09:00:00Z", "2026-12-01T17:00:00Z");
    const r = await te.createEntry({ startAt: "2026-12-01T10:00:00Z", endAt: "2026-12-01T11:00:00Z", projectId: crypto.randomUUID() });
    expect(r).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("Duplicate is explicit intent", () => {
  it("saves a copy over its own source range without the question, while a plain add of that range asks", async () => {
    const u = await makeUser("dup");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const source = await add("2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z");
    if (!source.ok) throw new Error(source.error);
    expect(await add("2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z")).toMatchObject({ ok: false, code: "confirm", concerns: { overlap: { count: 1 } } });

    const copied = await copy.duplicateEntry(source.value.id);
    expect(copied).toMatchObject({ ok: true });
    expect(await count(ws, u)).toBe(2);
    expect(await copy.duplicateEntry(source.value.id)).toMatchObject({ ok: true });
    expect(await count(ws, u)).toBe(3);
  });
});
