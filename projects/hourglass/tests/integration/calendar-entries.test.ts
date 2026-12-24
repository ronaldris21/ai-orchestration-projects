import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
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

const { listCalendarEntries } = await import("@/server/calendar-entries");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

const T = (iso: string) => new Date(iso);
const FROM = T("2026-03-09T00:00:00Z");
const TO = T("2026-03-16T00:00:00Z");

async function makeCaller(role: "owner" | "member" = "owner") {
  const userId = crypto.randomUUID();
  await db.insert(schema.user).values({ id: userId, name: "u", email: `cal-${userId.slice(0, 8)}@example.test`, timezone: "UTC" });
  const workspaceId = await createWorkspace(db, userId, "W");
  const m = await resolveMembership(db, userId, workspaceId);
  if (!m) throw new Error("no membership");
  current.ctx = { user: { id: userId, name: "u", email: "u@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: role === "owner" ? m.role : "member", sessionId: "s" };
  return { userId, workspaceId };
}

type Row = { workspaceId: string; userId: string };
const finished = (who: Row, start: string, end: string, description = "") => ({
  ...who,
  description,
  startedAt: T(start),
  endedAt: T(end),
  durationSeconds: Math.round((T(end).getTime() - T(start).getTime()) / 1000),
});

async function listed(from = FROM, to = TO) {
  const r = await listCalendarEntries({ from, to });
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return r.value;
}

describe("listCalendarEntries", () => {
  it("returns the entries that have time inside the range: started inside, carried over from before, or still running", async () => {
    const me = await makeCaller();
    await db.insert(schema.timeEntries).values([
      finished(me, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", "inside"),
      finished(me, "2026-03-08T22:00:00Z", "2026-03-09T02:00:00Z", "carried over from Sunday"),
      finished(me, "2026-03-15T23:00:00Z", "2026-03-16T01:00:00Z", "runs out of the range"),
      finished(me, "2026-03-07T09:00:00Z", "2026-03-08T09:00:00Z", "before"),
      finished(me, "2026-03-08T23:00:00Z", "2026-03-09T00:00:00Z", "ends exactly at the start"),
      finished(me, "2026-03-16T00:00:00Z", "2026-03-16T01:00:00Z", "starts exactly at the end"),
      finished(me, "2026-03-20T09:00:00Z", "2026-03-20T10:00:00Z", "after"),
    ]);
    await db.insert(schema.timeEntries).values({ ...me, description: "running since last week", startedAt: T("2026-03-05T09:00:00Z") });
    const rows = await listed();
    expect(rows.map((r) => r.description)).toEqual(["running since last week", "carried over from Sunday", "inside", "runs out of the range"]);
  });

  it("shows a running timer with no end and no duration", async () => {
    const me = await makeCaller();
    await db.insert(schema.timeEntries).values({ ...me, description: "now", startedAt: T("2026-03-10T09:00:00Z") });
    const [row] = await listed();
    expect(row).toMatchObject({ description: "now", endedAt: null, durationSeconds: null });
  });

  it("returns the project (color, client) and tags the editor needs", async () => {
    const me = await makeCaller();
    const [client] = await db.insert(schema.clients).values({ workspaceId: me.workspaceId, name: "Acme" }).returning();
    const [project] = await db.insert(schema.projects).values({ workspaceId: me.workspaceId, clientId: client!.id, name: "Site", color: "#2563eb" }).returning();
    const [tag] = await db.insert(schema.tags).values({ workspaceId: me.workspaceId, name: "design" }).returning();
    const [entry] = await db
      .insert(schema.timeEntries)
      .values({ ...finished(me, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", "with refs"), projectId: project!.id, billable: true })
      .returning();
    await db.insert(schema.timeEntryTags).values({ timeEntryId: entry!.id, tagId: tag!.id, workspaceId: me.workspaceId });
    const [row] = await listed();
    expect(row).toMatchObject({
      id: entry!.id,
      billable: true,
      durationSeconds: 3600,
      project: { id: project!.id, name: "Site", color: "#2563eb", clientName: "Acme" },
      tags: [{ id: tag!.id, name: "design" }],
    });
  });

  it("orders by start", async () => {
    const me = await makeCaller();
    await db.insert(schema.timeEntries).values([
      finished(me, "2026-03-12T09:00:00Z", "2026-03-12T10:00:00Z", "c"),
      finished(me, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", "a"),
      finished(me, "2026-03-11T09:00:00Z", "2026-03-11T10:00:00Z", "b"),
    ]);
    expect((await listed()).map((r) => r.description)).toEqual(["a", "b", "c"]);
  });

  it("returns only the caller's own entries, even for an owner, and never another workspace's", async () => {
    const colleague = await makeCaller();
    const other = await makeCaller();
    await db.insert(schema.timeEntries).values(finished(other, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", "someone else, other workspace"));
    const me = await makeCaller();
    await db.insert(schema.workspaceMembers).values({ workspaceId: me.workspaceId, userId: colleague.userId, role: "member" });
    await db.insert(schema.timeEntries).values([
      finished({ workspaceId: me.workspaceId, userId: colleague.userId }, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", "colleague, same workspace"),
      finished(me, "2026-03-10T11:00:00Z", "2026-03-10T12:00:00Z", "mine"),
    ]);
    expect((await listed()).map((r) => r.description)).toEqual(["mine"]);
  });

  it("never returns the caller's own entries from another workspace they belong to, finished or running", async () => {
    const other = await makeCaller();
    const me = await makeCaller();
    await db.insert(schema.workspaceMembers).values({ workspaceId: other.workspaceId, userId: me.userId, role: "member" });
    await db
      .insert(schema.timeEntries)
      .values(finished({ workspaceId: other.workspaceId, userId: me.userId }, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", "mine, other workspace"));
    await db.insert(schema.timeEntries).values({ workspaceId: other.workspaceId, userId: me.userId, description: "my running timer, other workspace", startedAt: T("2026-03-10T08:00:00Z") });
    await db.insert(schema.timeEntries).values({ ...other, description: "their running timer", startedAt: T("2026-03-10T09:00:00Z") });
    await db.insert(schema.timeEntries).values(finished(me, "2026-03-10T11:00:00Z", "2026-03-10T12:00:00Z", "mine"));
    expect((await listed()).map((r) => r.description)).toEqual(["mine"]);
  });

  it.each([
    ["an empty range", FROM, FROM],
    ["a backwards range", TO, FROM],
    ["more than 8 days", FROM, T("2026-03-18T00:00:00Z")],
  ])("refuses %s", async (_name, from, to) => {
    await makeCaller();
    expect(await listCalendarEntries({ from, to })).toMatchObject({ ok: false, code: "invalid" });
  });

  it("refuses a range that is not dates, without throwing", async () => {
    await makeCaller();
    for (const bad of [{ from: "x", to: "y" }, { from: null, to: null }, {}, { from: new Date("nope"), to: TO }]) {
      expect(await listCalendarEntries(bad as never)).toMatchObject({ ok: false, code: "invalid" });
    }
  });
});
