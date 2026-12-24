// CLK-128: Undo of a deleted entry takes only a server-issued token. deleteEntry writes a tombstone; restoreEntry
// consumes it. Every guard in the WHERE of the restore has a test that goes red when that guard is dropped.
import { and, eq, sql as dsql, type SQL } from "drizzle-orm";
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

const dbOverride = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db/client")>();
  return { ...actual, getDb: () => (dbOverride.db ?? actual.getDb()) as ReturnType<typeof actual.getDb> };
});

const te = await import("@/server/time-entries");

const sql = postgres(inject("databaseUrl"), { max: 6, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { timeEntries, timeEntryTags, timeEntryTombstones, workspaceMembers } = schema;

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

const GONE = { ok: false, code: "not_found", error: "This delete can no longer be undone." };
const HOUR = 3_600_000;

async function makeUser(label: string) {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name: label, email: `${label}-${id.slice(0, 8)}@example.test` });
  return id;
}
const addMember = (workspaceId: string, userId: string, role: schema.WorkspaceRole) => db.insert(workspaceMembers).values({ workspaceId, userId, role });

async function actAs(userId: string, workspaceId: string) {
  const m = await resolveMembership(db, userId, workspaceId);
  if (!m || m.workspace.id !== workspaceId) throw new Error("not a member");
  current.ctx = { user: { id: userId, name: "t", email: "t@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: "s" };
}

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return r.value;
}

let seq = 0;
async function makeProject(workspaceId: string, archived = false) {
  const [p] = await db
    .insert(schema.projects)
    .values({ workspaceId, name: `Project ${++seq}`, color: "#3366cc", archivedAt: archived ? new Date() : null })
    .returning();
  return p!;
}
async function makeTag(workspaceId: string, archived = false) {
  const [t] = await db
    .insert(schema.tags)
    .values({ workspaceId, name: `tag-${++seq}`, archivedAt: archived ? new Date() : null })
    .returning();
  return t!;
}

// confirmed: these tests add the same range repeatedly, which createEntry would otherwise ask about (CLK-184).
const span = { startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z", confirmed: true };
const entriesOf = (id: string) => db.select().from(timeEntries).where(eq(timeEntries.id, id));
const tombstonesOf = (workspaceId: string) => db.select().from(timeEntryTombstones).where(eq(timeEntryTombstones.workspaceId, workspaceId));
const linksOf = async (entryId: string) => (await db.select().from(timeEntryTags).where(eq(timeEntryTags.timeEntryId, entryId))).map((l) => l.tagId).sort();

/** Alice owns workspace A; Bob is a member of A; Carol owns workspace B. */
async function world() {
  const alice = await makeUser("alice");
  const bob = await makeUser("bob");
  const carol = await makeUser("carol");
  const wsA = await createWorkspace(db, alice, "A Co");
  const wsB = await createWorkspace(db, carol, "B Co");
  await addMember(wsA, bob, "member");
  return { alice, bob, carol, wsA, wsB };
}

/** A tombstone written straight into the table, as a corrupted or hand-made row would be. */
type Planted = Omit<Partial<typeof timeEntryTombstones.$inferInsert>, "expiresAt"> & { expiresAt?: SQL };
async function plant(o: Planted & Pick<typeof timeEntryTombstones.$inferInsert, "workspaceId" | "userId" | "deletedBy">) {
  const [t] = await db
    .insert(timeEntryTombstones)
    .values({
      entryId: crypto.randomUUID(),
      description: "planted",
      startedAt: new Date("2026-12-01T09:00:00Z"),
      endedAt: new Date("2026-12-01T10:00:00Z"),
      billable: false,
      createdAt: new Date("2026-12-01T10:00:00Z"),
      expiresAt: dsql`now() + interval '60 seconds'`,
      ...o,
    })
    .returning();
  return t!;
}

describe("the token is the only input (AC1)", () => {
  it("deleteEntry returns a token and an expiry, not the row", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...span, description: "private words" }));
    const out = unwrap(await te.deleteEntry(e.id));
    expect(Object.keys(out).sort()).toEqual(["id", "undoExpiresAt", "undoToken"]);
    expect(out.id).toBe(e.id);
    expect(out.undoToken).toMatch(/^[0-9a-f-]{36}$/);
    expect(out.undoToken).not.toBe(e.id);
  });

  it("a forged id, a live entry's id, the deleted entry's id and a snapshot object are all refused", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const live = unwrap(await te.createEntry(span));
    const gone = unwrap(await te.createEntry({ ...span, description: "gone" }));
    const del = unwrap(await te.deleteEntry(gone.id));
    const before = await db.select({ n: dsql<number>`count(*)::int` }).from(timeEntries).where(eq(timeEntries.workspaceId, wsA));

    const forged = crypto.randomUUID();
    expect(await te.restoreEntry(forged)).toEqual(GONE);
    expect(await te.restoreEntry(live.id)).toEqual(GONE);
    expect(await te.restoreEntry(gone.id)).toEqual(GONE);
    expect(await te.restoreEntry({ ...gone, id: forged })).toEqual(GONE);
    expect(await te.restoreEntry({ id: forged, userId: alice })).toEqual(GONE);
    expect(await te.restoreEntry(undefined)).toEqual(GONE);
    expect(await te.restoreEntry("'; drop table time_entries; --")).toEqual(GONE);
    expect(await entriesOf(forged)).toEqual([]);
    expect(await entriesOf(gone.id)).toEqual([]);
    expect(await db.select({ n: dsql<number>`count(*)::int` }).from(timeEntries).where(eq(timeEntries.workspaceId, wsA))).toEqual(before);

    expect(unwrap(await te.restoreEntry(del.undoToken)).id).toBe(gone.id);
  });

  it("deleting an entry the caller can't reach writes no tombstone", async () => {
    const { alice, bob, wsA } = await world();
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry(span));
    await actAs(bob, wsA);
    expect(await te.deleteEntry(e.id)).toMatchObject({ ok: false, code: "not_found" });
    expect(await tombstonesOf(wsA)).toEqual([]);
    expect(await entriesOf(e.id)).toHaveLength(1);
  });
});

describe("only the user who deleted it, in the workspace it was deleted in (AC1 main guard)", () => {
  it("another member and the owner of another workspace get nothing; the deleter still can undo", async () => {
    const { alice, bob, carol, wsA, wsB } = await world();
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry(span));
    const { undoToken } = unwrap(await te.deleteEntry(e.id));

    await actAs(bob, wsA);
    expect(await te.restoreEntry(undoToken)).toEqual(GONE);
    await actAs(carol, wsB);
    expect(await te.restoreEntry(undoToken)).toEqual(GONE);
    expect(await entriesOf(e.id)).toEqual([]);
    expect(await db.select().from(timeEntries).where(eq(timeEntries.userId, bob))).toEqual([]);

    await actAs(alice, wsA);
    expect(unwrap(await te.restoreEntry(undoToken)).id).toBe(e.id);
  });

  it("a member of two workspaces can't undo a delete from the other one", async () => {
    const { alice, wsA, wsB } = await world();
    await addMember(wsB, alice, "member");
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry(span));
    const { undoToken } = unwrap(await te.deleteEntry(e.id));

    await actAs(alice, wsB);
    expect(await te.restoreEntry(undoToken)).toEqual(GONE);
    expect(await entriesOf(e.id)).toEqual([]);
    expect(await db.select().from(timeEntries).where(eq(timeEntries.workspaceId, wsB))).toEqual([]);

    await actAs(alice, wsA);
    expect(unwrap(await te.restoreEntry(undoToken)).workspaceId).toBe(wsA);
  });

  it("an admin's token doesn't work for the entry's owner, and the admin's own does", async () => {
    const { alice, bob, wsA } = await world();
    await actAs(bob, wsA);
    const e = unwrap(await te.createEntry(span));
    await actAs(alice, wsA);
    const { undoToken } = unwrap(await te.deleteEntry(e.id));

    await actAs(bob, wsA);
    expect(await te.restoreEntry(undoToken)).toEqual(GONE);
    await actAs(alice, wsA);
    expect(unwrap(await te.restoreEntry(undoToken))).toMatchObject({ id: e.id, userId: bob });
  });

  it("an admin who was demoted, or whose entry owner left the workspace, can no longer restore", async () => {
    const { bob, wsA } = await world();
    const admin = await makeUser("admin");
    await addMember(wsA, admin, "admin");
    await actAs(bob, wsA);
    const e1 = unwrap(await te.createEntry(span));
    const e2 = unwrap(await te.createEntry({ startAt: "2026-12-02T09:00:00Z", endAt: "2026-12-02T10:00:00Z" }));
    await actAs(admin, wsA);
    const t1 = unwrap(await te.deleteEntry(e1.id)).undoToken;
    const t2 = unwrap(await te.deleteEntry(e2.id)).undoToken;

    await db.update(workspaceMembers).set({ role: "member" }).where(and(eq(workspaceMembers.workspaceId, wsA), eq(workspaceMembers.userId, admin)));
    await actAs(admin, wsA);
    expect(await te.restoreEntry(t1)).toEqual(GONE);

    await db.update(workspaceMembers).set({ role: "admin" }).where(and(eq(workspaceMembers.workspaceId, wsA), eq(workspaceMembers.userId, admin)));
    await db.delete(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, wsA), eq(workspaceMembers.userId, bob)));
    await actAs(admin, wsA);
    expect(await te.restoreEntry(t2)).toEqual(GONE);
    expect(await entriesOf(e1.id)).toEqual([]);
    expect(await entriesOf(e2.id)).toEqual([]);
  });
});

describe("the restored row comes from the record (AC2)", () => {
  it("every column and the tag links equal the row before the delete", async () => {
    const { alice, wsA } = await world();
    const p = await makeProject(wsA);
    const t1 = await makeTag(wsA);
    const t2 = await makeTag(wsA);
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...span, description: "full", projectId: p.id, tagIds: [t1.id, t2.id], billable: true }));
    await db.update(timeEntries).set({ createdAt: new Date("2026-11-20T08:00:00Z") }).where(eq(timeEntries.id, e.id));
    const [before] = await entriesOf(e.id);

    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    expect(await entriesOf(e.id)).toEqual([]);
    expect(await linksOf(e.id)).toEqual([]);
    const restored = unwrap(await te.restoreEntry(undoToken));

    const [after] = await entriesOf(e.id);
    const now = { ...after!, updatedAt: null };
    expect(now).toEqual({ ...before!, updatedAt: null });
    expect(restored.id).toBe(e.id);
    expect(now).toMatchObject({ workspaceId: wsA, userId: alice, createdBy: alice, projectId: p.id, billable: true, durationSeconds: 3600 });
    expect(await linksOf(e.id)).toEqual([t1.id, t2.id].sort());
  });

  it("an admin's restore keeps the owner as user and creator", async () => {
    const { alice, bob, wsA } = await world();
    await actAs(bob, wsA);
    const e = unwrap(await te.createEntry(span));
    await actAs(alice, wsA);
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    unwrap(await te.restoreEntry(undoToken));
    expect((await entriesOf(e.id))[0]).toMatchObject({ userId: bob, createdBy: bob });
  });

  it("a running entry comes back running with its original start", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const run = unwrap(await te.startTimer({ description: "running" })).entry;
    const { undoToken } = unwrap(await te.deleteEntry(run.id));
    const back = unwrap(await te.restoreEntry(undoToken));
    expect(back).toMatchObject({ id: run.id, endedAt: null, durationSeconds: null });
    expect(back.startedAt.getTime()).toBe(run.startedAt.getTime());
  });
});

describe("restore re-validates (AC3)", () => {
  it("a running entry conflicts with another running timer and the token survives for a retry", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const r1 = unwrap(await te.startTimer({ description: "r1" })).entry;
    const { undoToken } = unwrap(await te.deleteEntry(r1.id));
    unwrap(await te.startTimer({ description: "r2" }));

    expect(await te.restoreEntry(undoToken)).toMatchObject({ ok: false, code: "conflict" });
    expect(await entriesOf(r1.id)).toEqual([]);
    unwrap(await te.stopTimer());
    expect(unwrap(await te.restoreEntry(undoToken)).id).toBe(r1.id);
  });

  it("a conflict raised by the one-running index itself (a writer without the lock) is a conflict, not an error", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const r1 = unwrap(await te.startTimer({ description: "r1" })).entry;
    const { undoToken } = unwrap(await te.deleteEntry(r1.id));

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let inserted!: () => void;
    const insertedRow = new Promise<void>((resolve) => (inserted = resolve));
    const rival = db.transaction(async (tx) => {
      await tx.insert(timeEntries).values({ workspaceId: wsA, userId: alice, startedAt: new Date(Date.now() - 5000), description: "rival" });
      inserted();
      await held;
    });
    await insertedRow;
    const restoring = te.restoreEntry(undoToken);
    let waiting = false;
    for (let i = 0; i < 200 && !waiting; i++) {
      const [w] = await sql<{ n: number }[]>`select count(*)::int as n from pg_locks l join pg_stat_activity a using (pid) where l.locktype = 'transactionid' and not l.granted and a.datname = current_database()`;
      waiting = w!.n > 0;
      if (!waiting) await new Promise((r) => setTimeout(r, 25));
    }
    expect(waiting).toBe(true);
    release();
    await rival;
    expect(await restoring).toMatchObject({ ok: false, code: "conflict" });
  });

  it("a running entry that started over 999 hours ago is invalid and the token survives", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const t = await plant({ workspaceId: wsA, userId: alice, deletedBy: alice, startedAt: new Date(Date.now() - 1000 * HOUR), endedAt: null });
    expect(await te.restoreEntry(t.id)).toMatchObject({ ok: false, code: "invalid", error: "A running timer can't be longer than 999 hours." });
    const from1950 = await plant({ workspaceId: wsA, userId: alice, deletedBy: alice, startedAt: new Date("1950-01-01T00:00:00Z"), endedAt: null });
    expect(await te.restoreEntry(from1950.id)).toMatchObject({ ok: false, code: "invalid" });
    expect(await entriesOf(t.entryId)).toEqual([]);
    expect(await tombstonesOf(wsA)).toHaveLength(2);
  });

  it("a record that points at another workspace's project or tag is invalid and writes nothing", async () => {
    const { alice, wsA, wsB } = await world();
    const projB = await makeProject(wsB);
    const tagB = await makeTag(wsB);
    await actAs(alice, wsA);
    const withProject = await plant({ workspaceId: wsA, userId: alice, deletedBy: alice, projectId: projB.id });
    const withTag = await plant({ workspaceId: wsA, userId: alice, deletedBy: alice, tagIds: [tagB.id] });

    expect(await te.restoreEntry(withProject.id)).toMatchObject({ ok: false, code: "invalid", error: "Project not found.", fieldErrors: { projectId: ["Project not found."] } });
    expect(await te.restoreEntry(withTag.id)).toMatchObject({ ok: false, code: "invalid", error: "Tag not found.", fieldErrors: { tagIds: ["Tag not found."] } });
    expect(await entriesOf(withProject.entryId)).toEqual([]);
    expect(await entriesOf(withTag.entryId)).toEqual([]);
    expect(await db.select().from(timeEntryTags).where(eq(timeEntryTags.tagId, tagB.id))).toEqual([]);
  });

  it("a project or tag deleted during the window makes the restore invalid", async () => {
    const { alice, wsA } = await world();
    const p = await makeProject(wsA);
    const t = await makeTag(wsA);
    await actAs(alice, wsA);
    const e1 = unwrap(await te.createEntry({ ...span, projectId: p.id }));
    const e2 = unwrap(await te.createEntry({ ...span, tagIds: [t.id] }));
    const t1 = unwrap(await te.deleteEntry(e1.id)).undoToken;
    const t2 = unwrap(await te.deleteEntry(e2.id)).undoToken;
    await db.delete(schema.projects).where(eq(schema.projects.id, p.id));
    await db.delete(schema.tags).where(eq(schema.tags.id, t.id));

    expect(await te.restoreEntry(t1)).toMatchObject({ ok: false, code: "invalid", error: "Project not found." });
    expect(await te.restoreEntry(t2)).toMatchObject({ ok: false, code: "invalid", error: "Tag not found." });
    expect(await entriesOf(e1.id)).toEqual([]);
    expect(await entriesOf(e2.id)).toEqual([]);
  });

  it("an archived project and tag the entry already had are kept", async () => {
    const { alice, wsA } = await world();
    const p = await makeProject(wsA);
    const t = await makeTag(wsA);
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...span, projectId: p.id, tagIds: [t.id] }));
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    await db.update(schema.projects).set({ archivedAt: new Date() }).where(eq(schema.projects.id, p.id));
    await db.update(schema.tags).set({ archivedAt: new Date() }).where(eq(schema.tags.id, t.id));
    expect(unwrap(await te.restoreEntry(undoToken)).projectId).toBe(p.id);
    expect(await linksOf(e.id)).toEqual([t.id]);
  });
});

describe("window and single use (AC4)", () => {
  it("the token lives 60 seconds by the database clock", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry(span));
    const out = unwrap(await te.deleteEntry(e.id));
    const [t] = await db.select({ secs: dsql<number>`extract(epoch from expires_at - deleted_at)::int` }).from(timeEntryTombstones).where(eq(timeEntryTombstones.id, out.undoToken));
    expect(t?.secs).toBe(te.UNDO_WINDOW_SECONDS);
    expect(te.UNDO_WINDOW_SECONDS).toBe(60);
    expect(out.undoExpiresAt.getTime() - Date.now()).toBeGreaterThan(50_000);
    expect(out.undoExpiresAt.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
  });

  it("an expired token is refused and restores nothing", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry(span));
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    await db.update(timeEntryTombstones).set({ expiresAt: dsql`now() - interval '1 second'` }).where(eq(timeEntryTombstones.id, undoToken));
    expect(await te.restoreEntry(undoToken)).toEqual(GONE);
    expect(await entriesOf(e.id)).toEqual([]);
  });

  it("a second restore of the same token is refused and leaves one row", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry(span));
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    unwrap(await te.restoreEntry(undoToken));
    expect(await te.restoreEntry(undoToken)).toEqual(GONE);
    expect(await entriesOf(e.id)).toHaveLength(1);
    expect(await tombstonesOf(wsA)).toEqual([]);
  });

  it("two restores at once: exactly one wins, one row", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...span, description: "double click" }));
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    const answers = await Promise.all([te.restoreEntry(undoToken), te.restoreEntry(undoToken)]);
    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(answers.filter((a) => !a.ok)).toEqual([GONE]);
    expect(await entriesOf(e.id)).toHaveLength(1);
  });
});

describe("other refusals (AC5)", () => {
  it("a token from an earlier delete doesn't resurrect an entry that was deleted again", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry(span));
    const t1 = unwrap(await te.deleteEntry(e.id)).undoToken;
    unwrap(await te.restoreEntry(t1));
    const t2 = unwrap(await te.deleteEntry(e.id)).undoToken;
    expect(t2).not.toBe(t1);

    expect(await te.restoreEntry(t1)).toEqual(GONE);
    expect(await entriesOf(e.id)).toEqual([]);
    expect(unwrap(await te.restoreEntry(t2)).id).toBe(e.id);
  });
});

describe("owners going away", () => {
  it("a tombstone goes with its workspace", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry(span));
    unwrap(await te.deleteEntry(e.id));
    expect(await tombstonesOf(wsA)).toHaveLength(1);
    await db.delete(schema.workspaces).where(eq(schema.workspaces.id, wsA));
    expect(await tombstonesOf(wsA)).toEqual([]);
  });
});

describe("a failed restore leaves the token usable (CLK-85a AC3)", () => {
  const noEntry = async (entryId: string) => expect(await entriesOf(entryId)).toEqual([]);

  it("not allowed: an admin demoted for the attempt and re-promoted", async () => {
    const { bob, wsA } = await world();
    const admin = await makeUser("admin");
    await addMember(wsA, admin, "admin");
    await actAs(bob, wsA);
    const e = unwrap(await te.createEntry(span));
    await actAs(admin, wsA);
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    const setRole = (role: schema.WorkspaceRole) => db.update(workspaceMembers).set({ role }).where(and(eq(workspaceMembers.workspaceId, wsA), eq(workspaceMembers.userId, admin)));

    await setRole("member");
    await actAs(admin, wsA);
    expect(await te.restoreEntry(undoToken)).toEqual(GONE);
    await noEntry(e.id);
    await setRole("admin");
    await actAs(admin, wsA);
    expect(unwrap(await te.restoreEntry(undoToken)).id).toBe(e.id);
  });

  it("running conflict: the rival timer is deleted", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const r1 = unwrap(await te.startTimer({ description: "r1" })).entry;
    const { undoToken } = unwrap(await te.deleteEntry(r1.id));
    const rival = unwrap(await te.startTimer({ description: "r2" })).entry;

    expect(await te.restoreEntry(undoToken)).toMatchObject({ ok: false, code: "conflict" });
    await noEntry(r1.id);
    await db.delete(timeEntries).where(eq(timeEntries.id, rival.id));
    expect(unwrap(await te.restoreEntry(undoToken)).id).toBe(r1.id);
  });

  it("invalid start: the tombstone's start is brought into range", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const t = await plant({ workspaceId: wsA, userId: alice, deletedBy: alice, startedAt: new Date(Date.now() - 1000 * HOUR), endedAt: null });

    expect(await te.restoreEntry(t.id)).toMatchObject({ ok: false, code: "invalid" });
    await noEntry(t.entryId);
    await db.update(timeEntryTombstones).set({ startedAt: new Date(Date.now() - HOUR) }).where(eq(timeEntryTombstones.id, t.id));
    expect(unwrap(await te.restoreEntry(t.id)).id).toBe(t.entryId);
  });

  it("bad project: the project is restored", async () => {
    const { alice, wsA } = await world();
    const p = await makeProject(wsA);
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...span, projectId: p.id }));
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    await db.delete(schema.projects).where(eq(schema.projects.id, p.id));

    expect(await te.restoreEntry(undoToken)).toMatchObject({ ok: false, code: "invalid", error: "Project not found." });
    await noEntry(e.id);
    await db.insert(schema.projects).values({ id: p.id, workspaceId: wsA, name: p.name, color: p.color });
    expect(unwrap(await te.restoreEntry(undoToken)).projectId).toBe(p.id);
  });

  it("bad tag: the tag is restored", async () => {
    const { alice, wsA } = await world();
    const t = await makeTag(wsA);
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...span, tagIds: [t.id] }));
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    await db.delete(schema.tags).where(eq(schema.tags.id, t.id));

    expect(await te.restoreEntry(undoToken)).toMatchObject({ ok: false, code: "invalid", error: "Tag not found." });
    await noEntry(e.id);
    await db.insert(schema.tags).values({ id: t.id, workspaceId: wsA, name: t.name });
    expect(await linksOf(unwrap(await te.restoreEntry(undoToken)).id)).toEqual([t.id]);
  });

  it("already exists: the conflicting row is deleted", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const live = unwrap(await te.createEntry(span));
    const t = await plant({ workspaceId: wsA, userId: alice, deletedBy: alice, entryId: live.id });

    expect(await te.restoreEntry(t.id)).toEqual({ ok: false, code: "conflict", error: "This entry already exists." });
    expect(await tombstonesOf(wsA)).toHaveLength(1);
    await db.delete(timeEntries).where(eq(timeEntries.id, live.id));
    expect(unwrap(await te.restoreEntry(t.id)).id).toBe(live.id);
  });
});

describe("undo works for a role that cannot UPDATE tombstones (CLK-85a main guard)", () => {
  class Rollback extends Error {}

  it("deleteEntry then restoreEntry succeed, UPDATE on time_entry_tombstones is 42501, and the role is gone", async () => {
    const { alice, wsA } = await world();
    await actAs(alice, wsA);
    const role = `undo_probe_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
    let updateCode: string | undefined;
    let restored: string | undefined;
    try {
      await db.transaction(async (tx) => {
        await tx.execute(dsql.raw(`CREATE ROLE ${role} NOLOGIN`));
        await tx.execute(dsql.raw(`GRANT USAGE ON SCHEMA public TO ${role}`));
        await tx.execute(dsql.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`));
        await tx.execute(dsql.raw(`REVOKE UPDATE ON time_entry_tombstones FROM ${role}`));
        await tx.execute(dsql.raw(`SET LOCAL ROLE ${role}`));
        dbOverride.db = tx;
        try {
          const e = unwrap(await te.createEntry(span));
          const { undoToken } = unwrap(await te.deleteEntry(e.id));
          restored = unwrap(await te.restoreEntry(undoToken)).id;
          expect(restored).toBe(e.id);
        } finally {
          dbOverride.db = undefined;
        }
        try {
          await tx.transaction(async (sp) => {
            await sp.update(timeEntryTombstones).set({ description: "x" }).where(eq(timeEntryTombstones.workspaceId, wsA));
          });
        } catch (err) {
          updateCode = ((err as { cause?: { code?: string } }).cause ?? (err as { code?: string })).code;
        }
        throw new Rollback();
      });
    } catch (err) {
      if (!(err instanceof Rollback)) throw err;
    }
    expect(restored).toBeDefined();
    expect(updateCode).toBe("42501");
    expect(await sql`select 1 from pg_roles where rolname = ${role}`).toHaveLength(0);
  });
});
