// CLK-9: the entry-row server actions (edit, delete, undo, duplicate, continue) as the browser calls them. A server action
// is a public endpoint that takes ids from the client, so every one is tried by callers that must not reach the entry:
// another member, the owner of another workspace, and the entry's own user acting from a different workspace.
import { and, eq } from "drizzle-orm";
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
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const actions = await import("@/app/(app)/tracker/entry-actions");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { timeEntries, timeEntryTombstones, workspaceMembers } = schema;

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
  if (!m || m.workspace.id !== workspaceId) throw new Error("not a member");
  current.ctx = { user: { id: userId, name: "t", email: "t@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: "s" };
}

/** Alice owns workspace A; Bob and Eve are members of A; Carol owns workspace B and Bob is a member of B too. */
async function world() {
  const [alice, bob, eve, carol] = await Promise.all(["alice", "bob", "eve", "carol"].map(makeUser));
  const wsA = await createWorkspace(db, alice!, "A Co");
  const wsB = await createWorkspace(db, carol!, "B Co");
  await db.insert(workspaceMembers).values([
    { workspaceId: wsA, userId: bob!, role: "member" },
    { workspaceId: wsA, userId: eve!, role: "member" },
    { workspaceId: wsB, userId: bob!, role: "member" },
  ]);
  await actAs(bob!, wsA);
  const [entry] = await db
    .insert(timeEntries)
    .values({
      workspaceId: wsA,
      userId: bob!,
      createdBy: bob!,
      description: "bob's private words",
      billable: false,
      startedAt: new Date("2026-12-01T09:00:00Z"),
      endedAt: new Date("2026-12-01T10:00:00Z"),
      durationSeconds: 3600,
    })
    .returning();
  return { alice: alice!, bob: bob!, eve: eve!, carol: carol!, wsA, wsB, entryId: entry!.id };
}
type World = Awaited<ReturnType<typeof world>>;

const NOT_FOUND = { ok: false, code: "not_found" };
/** The times `world`'s entry shows, which a change of times sends along (CLK-422). */
const SHOWN = { startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z" };
const rowsIn = (workspaceId: string) => db.select().from(timeEntries).where(eq(timeEntries.workspaceId, workspaceId));
const untouched = async (w: World) => {
  const [row] = await db.select().from(timeEntries).where(eq(timeEntries.id, w.entryId));
  expect(row).toMatchObject({ description: "bob's private words", billable: false, workspaceId: w.wsA, userId: w.bob });
  expect(row!.startedAt.toISOString()).toBe("2026-12-01T09:00:00.000Z");
  expect(row!.endedAt?.toISOString()).toBe("2026-12-01T10:00:00.000Z");
  expect(await rowsIn(w.wsA)).toHaveLength(1);
  expect(await db.select().from(timeEntryTombstones).where(eq(timeEntryTombstones.workspaceId, w.wsA))).toHaveLength(0);
};
const ids = (w: World) => ({ other: [w.eve, w.wsA], foreign: [w.carol, w.wsB], elsewhere: [w.bob, w.wsB] }) as Record<string, [string, string]>;

describe("an entry the caller may not reach answers not_found and changes nothing", () => {
  for (const [who, label] of [
    ["other", "another member of the workspace"],
    ["foreign", "the owner of another workspace"],
    ["elsewhere", "the entry's own user, acting in another workspace"],
  ] as const) {
    describe(label, () => {
      it("updateEntryAction", async () => {
        const w = await world();
        await actAs(...ids(w)[who]!);
        expect(await actions.updateEntryAction(w.entryId, { description: "hijacked", billable: true })).toMatchObject(NOT_FOUND);
        expect(await actions.updateEntryAction(w.entryId, { startAt: "2026-12-01T08:00:00Z", endAt: "2026-12-01T20:00:00Z", expected: SHOWN })).toMatchObject(NOT_FOUND);
        await untouched(w);
      });

      it("deleteEntryAction", async () => {
        const w = await world();
        await actAs(...ids(w)[who]!);
        expect(await actions.deleteEntryAction(w.entryId)).toMatchObject(NOT_FOUND);
        await untouched(w);
      });

      it("duplicateEntryAction", async () => {
        const w = await world();
        await actAs(...ids(w)[who]!);
        expect(await actions.duplicateEntryAction(w.entryId)).toMatchObject(NOT_FOUND);
        await untouched(w);
        expect(await rowsIn(w.wsB)).toHaveLength(0);
      });

      it("continueEntryAction starts no timer and leaks nothing", async () => {
        const w = await world();
        await actAs(...ids(w)[who]!);
        const r = await actions.continueEntryAction(w.entryId);
        expect(r).toMatchObject(NOT_FOUND);
        expect(JSON.stringify(r)).not.toContain("private words");
        await untouched(w);
        expect(await rowsIn(w.wsB)).toHaveLength(0);
      });

      it("restoreEntryAction takes only the deleter's token, which stays usable", async () => {
        const w = await world();
        const deleted = await actions.deleteEntryAction(w.entryId);
        if (!deleted.ok) throw new Error(deleted.error);
        await actAs(...ids(w)[who]!);
        expect(await actions.restoreEntryAction(deleted.value.undoToken)).toMatchObject(NOT_FOUND);
        expect(await rowsIn(w.wsA)).toHaveLength(0);
        expect(await db.select().from(timeEntryTombstones).where(eq(timeEntryTombstones.id, deleted.value.undoToken))).toHaveLength(1);
        await actAs(w.bob, w.wsA);
        expect(await actions.restoreEntryAction(deleted.value.undoToken)).toMatchObject({ ok: true });
        await untouched(w);
      });
    });
  }

  it("an owner may edit and delete a member's entry, but duplicate and continue only copy the caller's own", async () => {
    const w = await world();
    await actAs(w.alice, w.wsA);
    expect(await actions.duplicateEntryAction(w.entryId)).toMatchObject(NOT_FOUND);
    expect(await actions.continueEntryAction(w.entryId)).toMatchObject(NOT_FOUND);
    expect(await rowsIn(w.wsA)).toHaveLength(1);
    expect(await actions.updateEntryAction(w.entryId, { description: "fixed by the owner" })).toMatchObject({ ok: true });
    expect(await actions.deleteEntryAction(w.entryId)).toMatchObject({ ok: true });
  });
});

describe("hostile input", () => {
  it.each([undefined, null, 42, {}, [], "not-a-uuid", "../../etc/passwd"])("every action answers not_found for the id %j", async (bad) => {
    const w = await world();
    await actAs(w.bob, w.wsA);
    for (const call of [
      () => actions.updateEntryAction(bad, { description: "x" }),
      () => actions.deleteEntryAction(bad),
      () => actions.duplicateEntryAction(bad),
      () => actions.continueEntryAction(bad),
      () => actions.restoreEntryAction(bad),
    ]) {
      expect(await call()).toMatchObject(NOT_FOUND);
    }
    await untouched(w);
  });

  it("updateEntryAction reads only description, billable, start and end from the client", async () => {
    const w = await world();
    const sneaky = { description: "ok", userId: w.eve, workspaceId: w.wsB, createdBy: w.eve } as never;
    expect(await actions.updateEntryAction(w.entryId, sneaky)).toMatchObject({ ok: true });
    const [row] = await db.select().from(timeEntries).where(and(eq(timeEntries.id, w.entryId)));
    expect(row).toMatchObject({ userId: w.bob, workspaceId: w.wsA, createdBy: w.bob, description: "ok" });
  });
});

describe("updateEntryAction rejects an end that is not after the start", () => {
  it.each([
    ["an end before the start", { startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T08:00:00Z" }],
    ["an end equal to the start", { startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T09:00:00Z" }],
    ["a new end before the stored start", { endAt: "2026-12-01T08:59:59Z" }],
    ["a new start after the stored end", { startAt: "2026-12-01T10:00:01Z" }],
    ["a range over 999 hours", { endAt: "2027-02-01T10:00:00Z" }],
  ])("%s", async (_name, patch) => {
    const w = await world();
    const r = await actions.updateEntryAction(w.entryId, { ...patch, expected: SHOWN });
    expect(r).toMatchObject({ ok: false, code: "invalid" });
    await untouched(w);
  });

  it("saves a valid range with an offset, and the duration follows", async () => {
    const w = await world();
    const r = await actions.updateEntryAction(w.entryId, { startAt: "2026-12-01T08:00:00-05:00", endAt: "2026-12-01T09:15:00-05:00", expected: SHOWN });
    expect(r).toMatchObject({ ok: true });
    const [row] = await db.select().from(timeEntries).where(eq(timeEntries.id, w.entryId));
    expect(row!.startedAt.toISOString()).toBe("2026-12-01T13:00:00.000Z");
    expect(row!.endedAt?.toISOString()).toBe("2026-12-01T14:15:00.000Z");
    expect(row!.durationSeconds).toBe(4500);
  });
});

describe("duplicate and continue", () => {
  async function withProjectAndTag(w: World) {
    const [project] = await db.insert(schema.projects).values({ workspaceId: w.wsA, name: "Site", color: "#3366cc", billableByDefault: false }).returning();
    const [tag] = await db.insert(schema.tags).values({ workspaceId: w.wsA, name: "design" }).returning();
    await db.update(timeEntries).set({ projectId: project!.id, billable: true }).where(eq(timeEntries.id, w.entryId));
    await db.insert(schema.timeEntryTags).values({ workspaceId: w.wsA, timeEntryId: w.entryId, tagId: tag!.id });
    return { project: project!, tag: tag! };
  }

  it("duplicate copies every field and the length, starts where the original ends, and the copy lists above it (it starts later)", async () => {
    const w = await world();
    const { project, tag } = await withProjectAndTag(w);
    const r = await actions.duplicateEntryAction(w.entryId);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.entry).toMatchObject({ description: "bob's private words", billable: true, durationSeconds: 3600, project: { id: project.id }, tags: [{ id: tag.id }] });
    expect(r.value.entry.id).not.toBe(w.entryId);
    expect(r.value.entry.startedAt.toISOString()).toBe("2026-12-01T10:00:00.000Z");
    expect(r.value.entry.endedAt.toISOString()).toBe("2026-12-01T11:00:00.000Z");
    const page = await import("@/app/(app)/tracker/entry-list-actions").then((m) => m.loadEntryPage("2026-12-02"));
    if (!page.ok) throw new Error(page.error);
    expect(page.value.entries.map((e) => e.id)).toEqual([r.value.entry.id, w.entryId]);
  });

  // CLK-321: America/New_York, 8 Mar 01:00-04:00 (2h) and 1 Nov 00:30-03:00 (3h30).
  it.each([
    ["spring", "2026-03-08T06:00:00Z", "2026-03-08T08:00:00Z", "2026-03-08T10:00:00.000Z"],
    ["autumn", "2026-11-01T04:30:00Z", "2026-11-01T08:00:00Z", "2026-11-01T11:30:00.000Z"],
  ])("duplicate on a %s clock-change day has the elapsed length of the original", async (_, start, end, copyEnd) => {
    const w = await world();
    const seconds = (Date.parse(end) - Date.parse(start)) / 1000;
    await db.update(timeEntries).set({ startedAt: new Date(start), endedAt: new Date(end), durationSeconds: seconds }).where(eq(timeEntries.id, w.entryId));
    const r = await actions.duplicateEntryAction(w.entryId);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.entry).toMatchObject({ startedAt: new Date(end), endedAt: new Date(copyEnd), durationSeconds: seconds });
  });

  it("duplicate and a time edit answer the overlap question over the wire, and save with the flag", async () => {
    const w = await world();
    await db.insert(timeEntries).values({ workspaceId: w.wsA, userId: w.bob, description: "Standup", startedAt: new Date("2026-12-01T10:30:00Z"), endedAt: new Date("2026-12-01T11:30:00Z"), durationSeconds: 3600 });
    const asked = await actions.duplicateEntryAction(w.entryId);
    expect(asked).toEqual({
      ok: false,
      code: "confirm",
      error: "Confirm this entry first.",
      concerns: { future: false, overlap: { count: 1, entries: [{ description: "Standup", startedAt: "2026-12-01T10:30:00.000Z", endedAt: "2026-12-01T11:30:00.000Z" }] } },
    });
    expect(await rowsIn(w.wsA)).toHaveLength(2);
    expect(await actions.duplicateEntryAction(w.entryId, true)).toMatchObject({ ok: true });
    expect(await rowsIn(w.wsA)).toHaveLength(3);

    const move = { startAt: "2026-12-01T10:45:00Z", endAt: "2026-12-01T11:00:00Z", expected: SHOWN };
    expect(await actions.updateEntryAction(w.entryId, move)).toMatchObject({ ok: false, code: "confirm", concerns: { overlap: { count: 2 } } });
    expect((await db.select().from(timeEntries).where(eq(timeEntries.id, w.entryId)))[0]!.startedAt.toISOString()).toBe("2026-12-01T09:00:00.000Z");
    expect(await actions.updateEntryAction(w.entryId, { ...move, confirmed: true })).toMatchObject({ ok: true });
  });

  it("duplicate of an entry whose project was archived is refused and writes nothing", async () => {
    const w = await world();
    const { project } = await withProjectAndTag(w);
    await db.update(schema.projects).set({ archivedAt: new Date() }).where(eq(schema.projects.id, project.id));
    expect(await actions.duplicateEntryAction(w.entryId)).toMatchObject({ ok: false, code: "invalid", error: "This project is archived.", field: "projectId" });
    expect(await rowsIn(w.wsA)).toHaveLength(1);
  });

  it("continue starts a running timer with the same description, billable flag, project and tags, and stops the one running", async () => {
    const w = await world();
    const { project, tag } = await withProjectAndTag(w);
    const first = await actions.continueEntryAction(w.entryId);
    if (!first.ok) throw new Error(first.error);
    await db.update(timeEntries).set({ startedAt: new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000) }).where(eq(timeEntries.id, first.value.id));
    const second = await actions.continueEntryAction(w.entryId);
    if (!second.ok) throw new Error(second.error);
    const running = (await rowsIn(w.wsA)).filter((e) => e.endedAt === null);
    expect(running.map((e) => e.id)).toEqual([second.value.id]);
    expect(running[0]).toMatchObject({ description: "bob's private words", billable: true, projectId: project.id, userId: w.bob });
    const links = await db.select().from(schema.timeEntryTags).where(eq(schema.timeEntryTags.timeEntryId, second.value.id));
    expect(links.map((l) => l.tagId)).toEqual([tag.id]);
    const [stopped] = await db.select().from(timeEntries).where(eq(timeEntries.id, first.value.id));
    expect(stopped!.endedAt).not.toBeNull();
  });
});
