// CLK-184: createEntry asks before it saves an entry that overlaps the caller's own entries or starts in the future.
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import * as schema from "@/db/schema";
import type { Context } from "@/server/context";
import type { RunningTimerPatch } from "@/server/time-entry-input";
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
  current.ctx = { user: { id: userId, name: "t", email: "t@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: "s" };
}

async function seed(workspaceId: string, userId: string, startedAt: string, endedAt: string | null, description = "") {
  // Callers pass separate Date.now() reads that can straddle a millisecond. Whole seconds make the duration equal the span
  // exactly, which time_entries_stopped_consistent requires (CLK-237).
  const wholeSecond = (iso: string) => new Date(Math.floor(new Date(iso).getTime() / 1000) * 1000);
  const s = wholeSecond(startedAt);
  const e = endedAt ? wholeSecond(endedAt) : null;
  const [row] = await db
    .insert(timeEntries)
    .values({ workspaceId, userId, description, startedAt: s, endedAt: e, durationSeconds: e ? (e.getTime() - s.getTime()) / 1000 : null })
    .returning({ id: timeEntries.id });
  return row!.id;
}

async function stored(id: string) {
  const [row] = await db.select().from(timeEntries).where(eq(timeEntries.id, id));
  return row!;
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
      concerns: {
        future: false,
        overlap: {
          count: 2,
          entries: [
            { startedAt: new Date("2026-12-01T08:00:00Z"), endedAt: new Date("2026-12-01T12:00:00Z") },
            { startedAt: new Date("2026-12-01T13:00:00Z"), endedAt: new Date("2026-12-01T17:55:00Z") },
          ],
        },
      },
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
    expect(r).toMatchObject({ ok: false, code: "confirm", concerns: { overlap: { count: 1, entries: [{ running: true }] } } });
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

const edit = (id: string, patch: Record<string, unknown>) => te.updateEntry(id, patch as never);

describe("updateEntry asks before saving a time change that overlaps", () => {
  it("an edit into another entry asks and saves nothing; the same edit confirmed saves", async () => {
    const u = await makeUser("edit");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, "2026-12-01T15:00:00Z", "2026-12-01T15:30:00Z", "Standup");
    await seed(ws, u, "2026-12-01T15:45:00Z", "2026-12-01T16:30:00Z", "Review");
    const id = await seed(ws, u, "2026-12-01T07:00:00Z", "2026-12-01T08:30:00Z", "Deep work");
    const move = { startAt: "2026-12-01T15:00:00Z", endAt: "2026-12-01T16:00:00Z" };

    const asked = await edit(id, move);
    expect(asked).toMatchObject({
      ok: false,
      code: "confirm",
      concerns: { future: false, overlap: { count: 2, entries: [{ description: "Standup" }, { description: "Review" }] } },
    });
    expect((await stored(id)).startedAt).toEqual(new Date("2026-12-01T07:00:00Z"));

    expect(await edit(id, { ...move, confirmed: true })).toMatchObject({ ok: true });
    expect(await stored(id)).toMatchObject({ startedAt: new Date("2026-12-01T15:00:00Z"), endedAt: new Date("2026-12-01T16:00:00Z"), durationSeconds: 3600 });
  });

  it("a confirmed flag cannot skip validation, and does not count as a change by itself", async () => {
    const u = await makeUser("editval");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const id = await seed(ws, u, "2026-12-01T07:00:00Z", "2026-12-01T08:00:00Z");
    expect(await edit(id, { startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T08:00:00Z", confirmed: true })).toMatchObject({ ok: false, code: "invalid" });
    expect(await edit(id, { confirmed: true })).toMatchObject({ ok: false, code: "invalid", error: "Nothing to update." });
  });

  it("an edit that only moves within its own old range does not count itself", async () => {
    const u = await makeUser("self");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const id = await seed(ws, u, "2026-12-01T09:00:00Z", "2026-12-01T12:00:00Z");
    expect(await edit(id, { startAt: "2026-12-01T10:00:00Z", endAt: "2026-12-01T11:00:00Z" })).toMatchObject({ ok: true });
    expect(await edit(id, { endAt: "2026-12-01T13:00:00Z" })).toMatchObject({ ok: true });
  });

  it("an edit that touches a neighbour or lands in free time saves silently", async () => {
    const u = await makeUser("free");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, "2026-12-01T10:00:00Z", "2026-12-01T11:00:00Z");
    const id = await seed(ws, u, "2026-12-01T07:00:00Z", "2026-12-01T08:00:00Z");
    expect(await edit(id, { startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z" })).toMatchObject({ ok: true });
    expect(await edit(id, { startAt: "2026-12-01T14:00:00Z", endAt: "2026-12-01T15:00:00Z" })).toMatchObject({ ok: true });
  });

  it("editing only the description, project, tags or billable never asks, even on an entry that already overlaps", async () => {
    const u = await makeUser("fields");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, "2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z");
    const id = await seed(ws, u, "2026-12-01T09:30:00Z", "2026-12-01T10:30:00Z");
    expect(await edit(id, { description: "renamed", billable: true })).toMatchObject({ ok: true });
    expect(await edit(id, { startAt: "2026-12-01T09:30:00Z", endAt: "2026-12-01T10:30:00Z", description: "same times" })).toMatchObject({ ok: true });
  });

  it("ignores other users' entries and the same user's entries in another workspace", async () => {
    const me = await makeUser("editme");
    const other = await makeUser("editother");
    const ws = await createWorkspace(db, me, "Mine");
    const elsewhere = await createWorkspace(db, me, "Elsewhere");
    await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: other, role: "member" });
    await seed(ws, other, "2026-12-01T09:00:00Z", "2026-12-01T17:00:00Z");
    await seed(elsewhere, me, "2026-12-01T09:00:00Z", "2026-12-01T17:00:00Z");
    await actAs(me, ws);
    const id = await seed(ws, me, "2026-12-01T07:00:00Z", "2026-12-01T08:00:00Z");
    expect(await edit(id, { startAt: "2026-12-01T10:00:00Z", endAt: "2026-12-01T11:00:00Z" })).toMatchObject({ ok: true });
  });

  it("an admin editing a member's entry is asked about that member's entries", async () => {
    const owner = await makeUser("admin");
    const member = await makeUser("mem");
    const ws = await createWorkspace(db, owner, "W");
    await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: member, role: "member" });
    await seed(ws, member, "2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z", "theirs");
    const id = await seed(ws, member, "2026-12-01T12:00:00Z", "2026-12-01T13:00:00Z");
    await seed(ws, owner, "2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z", "the admin's own");
    await actAs(owner, ws);
    expect(await edit(id, { startAt: "2026-12-01T15:00:00Z", endAt: "2026-12-01T16:00:00Z" })).toMatchObject({ ok: true });
    expect(await edit(id, { startAt: "2026-12-01T09:30:00Z", endAt: "2026-12-01T10:30:00Z" })).toMatchObject({ ok: false, code: "confirm", concerns: { overlap: { entries: [{ description: "theirs" }] } } });
  });

  it("stopping a running timer by giving it an end asks when that range overlaps", async () => {
    const u = await makeUser("stop");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, "2026-12-01T09:00:00Z", "2026-12-01T11:00:00Z");
    const running = await seed(ws, u, "2026-12-01T10:00:00Z", null);
    expect(await edit(running, { endAt: "2026-12-01T10:30:00Z" })).toMatchObject({ ok: false, code: "confirm" });
    expect((await stored(running)).endedAt).toBeNull();
    expect(await edit(running, { endAt: "2026-12-01T10:30:00Z", confirmed: true })).toMatchObject({ ok: true });
  });
});

describe("updateEntry on a running entry's start", () => {
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

  it("moving the start back over finished entries asks, saves nothing, and saves with confirmed", async () => {
    const u = await makeUser("runstart");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, hoursAgo(5), hoursAgo(4), "Earlier work");
    const running = await seed(ws, u, hoursAgo(1), null);
    const asked = await edit(running, { startAt: hoursAgo(4.5) });
    expect(asked).toMatchObject({ ok: false, code: "confirm", concerns: { overlap: { count: 1, entries: [{ description: "Earlier work" }] } } });
    expect((await stored(running)).startedAt.getTime()).toBeGreaterThan(Date.now() - 2 * 3_600_000);
    expect(await edit(running, { startAt: hoursAgo(4.5), confirmed: true })).toMatchObject({ ok: true });
    expect((await stored(running)).endedAt).toBeNull();
  });

  it("moving the start back into free time saves silently, and other users and workspaces are ignored", async () => {
    const me = await makeUser("runfree");
    const other = await makeUser("runother");
    const ws = await createWorkspace(db, me, "Mine");
    const elsewhere = await createWorkspace(db, me, "Elsewhere");
    await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: other, role: "member" });
    await seed(ws, other, hoursAgo(4), hoursAgo(3));
    await seed(elsewhere, me, hoursAgo(4), hoursAgo(3));
    await actAs(me, ws);
    const running = await seed(ws, me, hoursAgo(1), null);
    expect(await edit(running, { startAt: hoursAgo(3.5) })).toMatchObject({ ok: true });
  });

  it("a description-only edit of a running entry never asks", async () => {
    const u = await makeUser("rundesc");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, hoursAgo(3), hoursAgo(2));
    const running = await seed(ws, u, hoursAgo(2.5), null);
    expect(await edit(running, { description: "renamed" })).toMatchObject({ ok: true });
  });
});

describe("updateRunningTimer asks before moving the start over finished entries", () => {
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const move = (id: string, patch: RunningTimerPatch) => te.updateRunningTimer(id, patch);

  it("asks and saves nothing; the same move confirmed saves and the timer keeps running", async () => {
    const u = await makeUser("tbask");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    for (const [i, h] of [6, 5.5, 5, 4.5].entries()) await seed(ws, u, hoursAgo(h), hoursAgo(h - 0.25), `Earlier ${i}`);
    const running = await seed(ws, u, hoursAgo(1), null);
    const before = (await stored(running)).startedAt;

    const asked = await move(running, { startAt: hoursAgo(6.5) });
    expect(asked).toMatchObject({ ok: false, code: "confirm", concerns: { future: false, overlap: { count: 4 } } });
    if (asked.ok || asked.code !== "confirm") throw new Error("expected a question");
    expect(asked.concerns.overlap?.entries.map((e) => e.description)).toEqual(["Earlier 0", "Earlier 1", "Earlier 2"]);
    expect((await stored(running)).startedAt).toEqual(before);

    expect(await move(running, { startAt: hoursAgo(6.5), confirmed: true })).toMatchObject({ ok: true });
    const saved = await stored(running);
    expect(saved.startedAt.getTime()).toBeLessThan(before.getTime() - 5 * 3_600_000);
    expect(saved.endedAt).toBeNull();
  });

  it("a move into free time saves silently, and other users and workspaces are ignored", async () => {
    const me = await makeUser("tbfree");
    const other = await makeUser("tbother");
    const ws = await createWorkspace(db, me, "Mine");
    const elsewhere = await createWorkspace(db, me, "Elsewhere");
    await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: other, role: "member" });
    await seed(ws, other, hoursAgo(4), hoursAgo(3));
    await seed(elsewhere, me, hoursAgo(4), hoursAgo(3));
    await seed(ws, me, hoursAgo(6), hoursAgo(5));
    await actAs(me, ws);
    const running = await seed(ws, me, hoursAgo(1), null);
    expect(await move(running, { startAt: hoursAgo(3.5) })).toMatchObject({ ok: true });
    expect(await move(running, { startAt: hoursAgo(4.9) })).toMatchObject({ ok: true });
  });

  it("description, project, tags and billable edits never ask, even when the timer already overlaps; neither does the start it already has", async () => {
    const u = await makeUser("tbother-fields");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, hoursAgo(3), hoursAgo(2));
    const wholeSecond = new Date(Math.floor((Date.now() - 2.5 * 3_600_000) / 1000) * 1000).toISOString();
    const running = await seed(ws, u, wholeSecond, null);
    const startAt = wholeSecond;
    expect(await move(running, { description: "renamed", billable: true })).toMatchObject({ ok: true });
    expect(await move(running, { startAt })).toMatchObject({ ok: true });
    expect(await move(running, { startAt, description: "again" })).toMatchObject({ ok: true });
  });

  it("seeds a span whose two times straddle a millisecond (CLK-237)", async () => {
    const u = await makeUser("tbms");
    const ws = await createWorkspace(db, u, "W");
    const base = Math.floor(Date.now() / 1000) * 1000 - 7_200_000;
    const id = await seed(ws, u, new Date(base + 999).toISOString(), new Date(base + 3_600_000 + 1_000).toISOString());
    expect((await stored(id)).durationSeconds).toBe(3601);
  });

  it("validation comes before the question, and confirmed alone is not a change", async () => {
    const u = await makeUser("tbvalid");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    await seed(ws, u, hoursAgo(3), hoursAgo(2));
    const running = await seed(ws, u, hoursAgo(1), null);
    expect(await move(running, { startAt: new Date(Date.now() + 3_600_000).toISOString() })).toMatchObject({ ok: false, code: "invalid" });
    expect(await move(running, { confirmed: true })).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("the overlap message names the entries", () => {
  it("lists the first three by start with their descriptions, and counts all", async () => {
    const u = await makeUser("names");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    for (const [i, hour] of ["13", "09", "11", "10", "12"].entries()) await seed(ws, u, `2026-12-01T${hour}:00:00Z`, `2026-12-01T${hour}:30:00Z`, `Entry ${i}`);
    const r = await add("2026-12-01T08:00:00Z", "2026-12-01T14:00:00Z");
    expect(r).toMatchObject({ ok: false, code: "confirm" });
    if (r.ok || r.code !== "confirm") throw new Error("expected a question");
    expect(r.concerns.overlap?.count).toBe(5);
    expect(r.concerns.overlap?.entries.map((e) => e.startedAt.toISOString().slice(11, 13))).toEqual(["09", "10", "11"]);
    expect(r.concerns.overlap?.entries.map((e) => e.description)).toEqual(["Entry 1", "Entry 3", "Entry 2"]);
  });
});

describe("Duplicate runs the same check", () => {
  it("places the copy right after its source with the same length, and saves silently when that slot is free", async () => {
    const u = await makeUser("dupfree");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const id = await seed(ws, u, "2026-12-01T09:00:00Z", "2026-12-01T10:30:00Z", "Design");
    const copied = await copy.duplicateEntry(id);
    if (!copied.ok) throw new Error(copied.error);
    expect(copied.value).toMatchObject({ description: "Design", startedAt: new Date("2026-12-01T10:30:00Z"), endedAt: new Date("2026-12-01T12:00:00Z"), durationSeconds: 5400 });
    expect(await count(ws, u)).toBe(2);
  });

  it("asks when the slot after the source is taken, saves nothing, and saves with confirmed", async () => {
    const u = await makeUser("duptaken");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const id = await seed(ws, u, "2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z");
    await seed(ws, u, "2026-12-01T10:30:00Z", "2026-12-01T11:30:00Z", "Standup");
    const asked = await copy.duplicateEntry(id);
    expect(asked).toMatchObject({ ok: false, code: "confirm", concerns: { overlap: { count: 1, entries: [{ description: "Standup" }] } } });
    expect(await count(ws, u)).toBe(2);
    expect(await copy.duplicateEntry(id, { confirmed: true })).toMatchObject({ ok: true });
    expect(await count(ws, u)).toBe(3);
  });

  it("never reports its own source as the overlap, and still refuses a missing or foreign id", async () => {
    const u = await makeUser("dupself");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const id = await seed(ws, u, "2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z");
    expect(await copy.duplicateEntry(id)).toMatchObject({ ok: true });
    expect(await copy.duplicateEntry(crypto.randomUUID())).toMatchObject({ ok: false, code: "not_found" });
  });
});
