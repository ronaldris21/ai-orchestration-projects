// CLK-13: time entries carry an optional project and any number of tags. The exported functions are called as the app
// calls them; only getContext() is replaced. @/db/client is replaced by the same Drizzle client with a statement
// counter, so "one query, no N+1" is measured rather than assumed.
import { and, eq, inArray, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import * as schema from "@/db/schema";
import type { Context } from "@/server/context";
import { createWorkspace, resolveMembership } from "@/server/workspaces";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
const statements = vi.hoisted(() => ({ n: 0 }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));
vi.mock("@/db/client", async () => {
  const { drizzle: make } = await import("drizzle-orm/postgres-js");
  const pg = (await import("postgres")).default;
  const all = await import("@/db/schema");
  let db: ReturnType<typeof make<typeof all>> | undefined;
  return {
    getDb: () => (db ??= make(pg(process.env.DATABASE_URL!, { max: 6, onnotice: () => {} }), { schema: all, logger: { logQuery: () => void statements.n++ } })),
  };
});

const te = await import("@/server/time-entries");
const { deleteProject } = await import("@/server/projects");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { timeEntries, timeEntryTags, projects, tags, clients } = schema;

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return r.value;
}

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

let seq = 0;
async function makeProject(workspaceId: string, o: { billableByDefault?: boolean; archived?: boolean; clientName?: string } = {}) {
  seq++;
  let clientId: string | null = null;
  if (o.clientName) {
    const [c] = await db.insert(clients).values({ workspaceId, name: o.clientName }).returning({ id: clients.id });
    clientId = c!.id;
  }
  const [p] = await db
    .insert(projects)
    .values({ workspaceId, clientId, name: `Project ${seq}`, color: "#3366cc", billableByDefault: o.billableByDefault ?? true, archivedAt: o.archived ? new Date() : null })
    .returning();
  return p!;
}

async function makeTag(workspaceId: string, name: string, archived = false) {
  const [t] = await db
    .insert(tags)
    .values({ workspaceId, name: `${name}-${++seq}`, archivedAt: archived ? new Date() : null })
    .returning();
  return t!;
}

/** Two workspaces, each with an owner, and a project and a tag in each. */
async function twoWorkspaces() {
  const alice = await makeUser("alice");
  const bob = await makeUser("bob");
  const wsA = await createWorkspace(db, alice, "A Co");
  const wsB = await createWorkspace(db, bob, "B Co");
  return { alice, bob, wsA, wsB, projA: await makeProject(wsA), projB: await makeProject(wsB), tagA: await makeTag(wsA, "a"), tagB: await makeTag(wsB, "b") };
}

// confirmed: these tests add the same range repeatedly, which createEntry would otherwise ask about (CLK-184).
const times = { startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z", confirmed: true };
/** The refusal Postgres gave: its code and the constraint it names. */
const refusalOf = async (write: PromiseLike<unknown>) => ((await Promise.resolve(write).catch((e: unknown) => e)) as { cause?: { code?: string; constraint_name?: string } } | undefined)?.cause;
const linksOf = async (entryId: string) => (await db.select().from(timeEntryTags).where(eq(timeEntryTags.timeEntryId, entryId))).map((l) => l.tagId).sort();

describe("workspace isolation of the project and tag references (IDOR)", () => {
  it("a project of another workspace is refused by start, create, update and running update", async () => {
    const { alice, wsA, projB } = await twoWorkspaces();
    await actAs(alice, wsA);
    const own = unwrap(await te.createEntry(times));
    const running = unwrap(await te.startTimer({})).entry;
    const expected = { ok: false, code: "invalid", error: "Project not found.", fieldErrors: { projectId: ["Project not found."] } };

    const answers = {
      createEntry: await te.createEntry({ ...times, projectId: projB.id }),
      updateEntry: await te.updateEntry(own.id, { projectId: projB.id }),
      updateRunningTimer: await te.updateRunningTimer(running.id, { projectId: projB.id }),
      startTimer: await te.startTimer({ projectId: projB.id }),
    };
    expect(answers).toEqual({ createEntry: expected, updateEntry: expected, updateRunningTimer: expected, startTimer: expected });

    expect(await db.select({ id: timeEntries.id }).from(timeEntries).where(eq(timeEntries.projectId, projB.id))).toEqual([]);
  });

  it("a tag of another workspace is refused by start, create, update and running update, and writes no link", async () => {
    const { alice, wsA, tagB } = await twoWorkspaces();
    await actAs(alice, wsA);
    const own = unwrap(await te.createEntry(times));
    const running = unwrap(await te.startTimer({})).entry;
    const expected = { ok: false, code: "invalid", error: "Tag not found.", fieldErrors: { tagIds: ["Tag not found."] } };

    const answers = {
      createEntry: await te.createEntry({ ...times, tagIds: [tagB.id] }),
      updateEntry: await te.updateEntry(own.id, { tags: { add: [tagB.id], remove: [] } }),
      updateRunningTimer: await te.updateRunningTimer(running.id, { tags: { add: [tagB.id], remove: [] } }),
      startTimer: await te.startTimer({ tagIds: [tagB.id] }),
    };
    expect(answers).toEqual({ createEntry: expected, updateEntry: expected, updateRunningTimer: expected, startTimer: expected });

    expect(await db.select().from(timeEntryTags).where(eq(timeEntryTags.tagId, tagB.id))).toEqual([]);
  });

  it("the database itself refuses a link between a workspace and another workspace's tag", async () => {
    const { alice, wsA, tagB } = await twoWorkspaces();
    await actAs(alice, wsA);
    const entry = unwrap(await te.createEntry(times));
    expect(await refusalOf(db.insert(timeEntryTags).values({ timeEntryId: entry.id, tagId: tagB.id, workspaceId: wsA }))).toMatchObject({ code: "23503", constraint_name: "time_entry_tags_tag_fk" });
  });

  // CLK-135: no server code in these. The writes go straight to the tables, as a path that forgot its check would.
  describe("the database itself, without the server's check", () => {
    const row = (workspaceId: string, userId: string, projectId: string | null) => ({ workspaceId, userId, projectId, startedAt: new Date(times.startAt), endedAt: new Date(times.endAt), durationSeconds: 3600 });
    const projectFk = { code: "23503", constraint_name: "time_entries_project_fk" };
    const entryFk = { code: "23503", constraint_name: "time_entry_tags_entry_fk" };

    it("refuses an entry with another workspace's project, on insert and on update, and keeps the entry as it was", async () => {
      const { alice, wsA, projA, projB } = await twoWorkspaces();
      expect(await refusalOf(db.insert(timeEntries).values(row(wsA, alice, projB.id)))).toMatchObject(projectFk);
      const [entry] = await db.insert(timeEntries).values(row(wsA, alice, projA.id)).returning();
      expect(await refusalOf(db.update(timeEntries).set({ projectId: projB.id }).where(eq(timeEntries.id, entry!.id)))).toMatchObject(projectFk);
      expect(await db.select({ workspaceId: timeEntries.workspaceId, projectId: timeEntries.projectId }).from(timeEntries).where(eq(timeEntries.userId, alice))).toEqual([{ workspaceId: wsA, projectId: projA.id }]);
    });

    it("refuses a tag link of one workspace on another's entry, on insert and on update", async () => {
      const { alice, bob, wsA, wsB, tagA, tagB } = await twoWorkspaces();
      const [entryA] = await db.insert(timeEntries).values(row(wsA, alice, null)).returning();
      const [entryB] = await db.insert(timeEntries).values(row(wsB, bob, null)).returning();
      // The link's tag and workspace agree, so the tag's own key has nothing to say.
      expect(await refusalOf(db.insert(timeEntryTags).values({ timeEntryId: entryA!.id, tagId: tagB.id, workspaceId: wsB }))).toMatchObject(entryFk);
      await db.insert(timeEntryTags).values({ timeEntryId: entryA!.id, tagId: tagA.id, workspaceId: wsA });
      expect(await refusalOf(db.update(timeEntryTags).set({ timeEntryId: entryB!.id }).where(eq(timeEntryTags.timeEntryId, entryA!.id)))).toMatchObject(entryFk);
      expect([await linksOf(entryA!.id), await linksOf(entryB!.id)]).toEqual([[tagA.id], []]);
    });

    it("takes an entry with no project, one with its own workspace's project, and a link inside one workspace", async () => {
      const { alice, wsA, projA, tagA } = await twoWorkspaces();
      const made = await db.insert(timeEntries).values([row(wsA, alice, null), row(wsA, alice, projA.id)]).returning();
      await db.insert(timeEntryTags).values(made.map((e) => ({ timeEntryId: e.id, tagId: tagA.id, workspaceId: wsA })));
      expect(made.map((e) => e.projectId)).toEqual([null, projA.id]);
      for (const e of made) expect(await linksOf(e.id)).toEqual([tagA.id]);
    });
  });

  it("an unknown id gets exactly the answer a foreign id gets", async () => {
    const { alice, wsA, projB, tagB } = await twoWorkspaces();
    await actAs(alice, wsA);
    const unknown = crypto.randomUUID();
    expect(await te.createEntry({ ...times, projectId: unknown })).toEqual(await te.createEntry({ ...times, projectId: projB.id }));
    expect(await te.createEntry({ ...times, tagIds: [unknown] })).toEqual(await te.createEntry({ ...times, tagIds: [tagB.id] }));
  });

  it("a member's entry in the right workspace but a project id of a third workspace is refused for an admin editing it", async () => {
    const { alice, wsA, projB } = await twoWorkspaces();
    const member = await makeUser("member");
    await db.insert(schema.workspaceMembers).values({ workspaceId: wsA, userId: member, role: "member" });
    await actAs(member, wsA);
    const e = unwrap(await te.createEntry(times));
    await actAs(alice, wsA);
    expect(await te.updateEntry(e.id, { projectId: projB.id })).toMatchObject({ ok: false, fieldErrors: { projectId: ["Project not found."] } });
  });
});

describe("setting and reading a project and tags", () => {
  it("start, create and update store the project and the tags, and listEntries and getRunning return them", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const client = "Acme";
    const p = await makeProject(wsA, { clientName: client });
    const t1 = await makeTag(wsA, "zeta");
    const t2 = await makeTag(wsA, "alpha");
    await actAs(alice, wsA);

    const created = unwrap(await te.createEntry({ ...times, projectId: p.id, tagIds: [t1.id, t2.id, t1.id] }));
    expect(created.projectId).toBe(p.id);
    expect(await linksOf(created.id)).toEqual([t1.id, t2.id].sort());

    const { entry: running } = unwrap(await te.startTimer({ projectId: p.id, tagIds: [t1.id] }));
    expect(running.projectId).toBe(p.id);
    const now = await te.getRunning();
    expect(now).toMatchObject({ id: running.id, project: { id: p.id, name: p.name, color: "#3366cc", clientName: client }, tags: [{ id: t1.id, name: t1.name }] });

    const [listed] = unwrap(await te.listEntries({ from: "2026-12-01T00:00:00Z", to: "2026-12-02T00:00:00Z" }));
    expect(listed).toMatchObject({ id: created.id, project: { id: p.id, clientName: client } });
    expect(listed!.tags.map((t) => t.name)).toEqual([t2.name, t1.name]);

    const cleared = unwrap(await te.updateEntry(created.id, { projectId: null, tags: { add: [], remove: [t1.id, t2.id] } }));
    expect(cleared.projectId).toBeNull();
    expect(await linksOf(created.id)).toEqual([]);
    const [again] = unwrap(await te.listEntries({ from: "2026-12-01T00:00:00Z", to: "2026-12-02T00:00:00Z" }));
    expect(again).toMatchObject({ project: null, tags: [] });
  });

  it("a patch that doesn't mention the project or tags leaves them alone; a tags-only patch is a valid change and bumps updated_at", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const p = await makeProject(wsA);
    const t = await makeTag(wsA, "keep");
    const t2 = await makeTag(wsA, "more");
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...times, projectId: p.id, tagIds: [t.id] }));
    const edited = unwrap(await te.updateEntry(e.id, { description: "only text" }));
    expect(edited.projectId).toBe(p.id);
    expect(await linksOf(e.id)).toEqual([t.id]);

    await db.update(timeEntries).set({ updatedAt: new Date("2026-01-01T00:00:00Z") }).where(eq(timeEntries.id, e.id));
    const retagged = unwrap(await te.updateEntry(e.id, { tags: { add: [t2.id], remove: [] } }));
    expect(retagged.updatedAt.getTime()).toBeGreaterThan(new Date("2026-01-02T00:00:00Z").getTime());
    expect(await linksOf(e.id)).toEqual([t.id, t2.id].sort());
    unwrap(await te.updateEntry(e.id, { tags: { add: [], remove: [t.id] } }));
    expect(await linksOf(e.id)).toEqual([t2.id]);
  });

  it("updateRunningTimer sets and clears the project and tags of the running timer", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const p = await makeProject(wsA);
    const t = await makeTag(wsA, "run");
    await actAs(alice, wsA);
    const { entry } = unwrap(await te.startTimer({}));
    expect(unwrap(await te.updateRunningTimer(entry.id, { projectId: p.id, tags: { add: [t.id], remove: [] } })).projectId).toBe(p.id);
    expect(await linksOf(entry.id)).toEqual([t.id]);
    expect(unwrap(await te.updateRunningTimer(entry.id, { projectId: null, tags: { add: [], remove: [t.id] } })).projectId).toBeNull();
    expect(await linksOf(entry.id)).toEqual([]);
  });
});

describe("archived projects and tags", () => {
  it("an archived project or tag can't be newly set", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const p = await makeProject(wsA, { archived: true });
    const t = await makeTag(wsA, "old", true);
    await actAs(alice, wsA);
    expect(await te.createEntry({ ...times, projectId: p.id })).toMatchObject({ ok: false, error: "This project is archived.", fieldErrors: { projectId: ["This project is archived."] } });
    expect(await te.startTimer({ tagIds: [t.id] })).toMatchObject({ ok: false, error: "This tag is archived.", fieldErrors: { tagIds: ["This tag is archived."] } });
    const e = unwrap(await te.createEntry(times));
    expect(await te.updateEntry(e.id, { projectId: p.id })).toMatchObject({ ok: false, fieldErrors: { projectId: ["This project is archived."] } });
  });

  it("an entry that already has a project keeps it after the project is archived, through edits and a resend", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const p = await makeProject(wsA);
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...times, projectId: p.id }));
    await db.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, p.id));
    expect(unwrap(await te.updateEntry(e.id, { description: "still fine" })).projectId).toBe(p.id);
    expect(unwrap(await te.updateEntry(e.id, { projectId: p.id, description: "resent" })).projectId).toBe(p.id);
    const [listed] = unwrap(await te.listEntries({ from: "2026-12-01T00:00:00Z", to: "2026-12-02T00:00:00Z" }));
    expect(listed!.project).toMatchObject({ id: p.id, archived: true });
  });

  it("an archived tag already on the entry stays alongside a newly added active tag; a new archived one is refused", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const old = await makeTag(wsA, "old");
    const fresh = await makeTag(wsA, "fresh");
    const other = await makeTag(wsA, "other", true);
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...times, tagIds: [old.id] }));
    await db.update(tags).set({ archivedAt: new Date() }).where(eq(tags.id, old.id));
    unwrap(await te.updateEntry(e.id, { tags: { add: [fresh.id], remove: [] } }));
    expect(await linksOf(e.id)).toEqual([old.id, fresh.id].sort());
    expect(await te.updateEntry(e.id, { tags: { add: [other.id], remove: [] } })).toMatchObject({ ok: false, fieldErrors: { tagIds: ["This tag is archived."] } });
    expect(await linksOf(e.id)).toEqual([old.id, fresh.id].sort());
  });
});

describe("billable follows the project's default", () => {
  it("is taken from a newly set project when billable isn't sent, and an explicit value wins", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const yes = await makeProject(wsA, { billableByDefault: true });
    const no = await makeProject(wsA, { billableByDefault: false });
    await actAs(alice, wsA);

    expect(unwrap(await te.createEntry({ ...times, projectId: yes.id })).billable).toBe(true);
    expect(unwrap(await te.createEntry({ ...times, projectId: no.id })).billable).toBe(false);
    expect(unwrap(await te.createEntry({ ...times, projectId: yes.id, billable: false })).billable).toBe(false);
    expect(unwrap(await te.createEntry({ ...times, projectId: no.id, billable: true })).billable).toBe(true);
    expect(unwrap(await te.createEntry(times)).billable).toBe(false);
    expect(unwrap(await te.startTimer({ projectId: yes.id })).entry.billable).toBe(true);
  });

  it("changing, clearing or resending the project on update keeps billable (CLK-159)", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const yes = await makeProject(wsA, { billableByDefault: true });
    const no = await makeProject(wsA, { billableByDefault: false });
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...times, projectId: yes.id }));
    expect(e.billable).toBe(true);
    expect(unwrap(await te.updateEntry(e.id, { projectId: no.id })).billable).toBe(true); // a non-billable project: kept
    expect(unwrap(await te.updateEntry(e.id, { billable: false })).billable).toBe(false);
    expect(unwrap(await te.updateEntry(e.id, { projectId: no.id })).billable).toBe(false); // same project: not a change
    expect(unwrap(await te.updateEntry(e.id, { projectId: yes.id })).billable).toBe(false); // it had a project: kept
    expect(unwrap(await te.updateEntry(e.id, { projectId: null })).billable).toBe(false);
    expect(unwrap(await te.updateEntry(e.id, { projectId: no.id, billable: true })).billable).toBe(true);
    expect(unwrap(await te.updateEntry(e.id, { projectId: yes.id, billable: false })).billable).toBe(false);
  });

  it("updateRunningTimer applies the same rule", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const yes = await makeProject(wsA, { billableByDefault: true });
    await actAs(alice, wsA);
    const { entry } = unwrap(await te.startTimer({}));
    expect(unwrap(await te.updateRunningTimer(entry.id, { projectId: yes.id })).billable).toBe(true);
  });
});

describe("listEntries reads everything in one statement", () => {
  it("20 entries with 3 tags each, a project and a client: one statement, 20 rows, tags sorted by name", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const p = await makeProject(wsA, { clientName: "Big Client" });
    const ts = [await makeTag(wsA, "c"), await makeTag(wsA, "a"), await makeTag(wsA, "b")];
    await actAs(alice, wsA);
    for (let i = 0; i < 20; i++) {
      unwrap(await te.createEntry({ startAt: new Date(Date.UTC(2026, 11, 1, 0, i)), endAt: new Date(Date.UTC(2026, 11, 1, 0, i, 30)), projectId: p.id, tagIds: ts.map((t) => t.id) }));
    }

    statements.n = 0;
    const rows = unwrap(await te.listEntries({ from: "2026-12-01T00:00:00Z", to: "2026-12-02T00:00:00Z" }));
    expect(statements.n).toBe(1);
    expect(rows).toHaveLength(20);
    const byName = [...ts].sort((a, b) => a.name.localeCompare(b.name));
    for (const r of rows) {
      expect(r.tags.map((t) => t.id)).toEqual(byName.map((t) => t.id));
      expect(r.project).toMatchObject({ id: p.id, clientName: "Big Client" });
    }

    statements.n = 0;
    unwrap(await te.startTimer({ projectId: p.id, tagIds: ts.map((t) => t.id) }));
    statements.n = 0;
    expect((await te.getRunning())?.tags).toHaveLength(3);
    expect(statements.n).toBe(1);
  });

  it("an entry whose project is in another workspace (a bad row) never shows that project", async () => {
    const { alice, wsA, projB } = await twoWorkspaces();
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry(times));
    // The database refuses such a row (CLK-135), so it is written with the foreign keys off: the read checks the workspace itself.
    await db.transaction(async (tx) => {
      await tx.execute(dsql`set local session_replication_role = replica`);
      await tx.update(timeEntries).set({ projectId: projB.id }).where(eq(timeEntries.id, e.id));
    });
    const [listed] = unwrap(await te.listEntries({ from: "2026-12-01T00:00:00Z", to: "2026-12-02T00:00:00Z" }));
    expect(listed).toMatchObject({ id: e.id, projectId: projB.id, project: null });
  });
});

describe("delete, restore and the foreign keys", () => {
  it("deleteEntry removes the links; restoreEntry(token) brings the project and tags back", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const p = await makeProject(wsA);
    const t = await makeTag(wsA, "undo");
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...times, projectId: p.id, tagIds: [t.id] }));
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    expect(await linksOf(e.id)).toEqual([]);

    unwrap(await te.restoreEntry(undoToken));
    const [listed] = unwrap(await te.listEntries({ from: "2026-12-01T00:00:00Z", to: "2026-12-02T00:00:00Z" }));
    expect(listed).toMatchObject({ id: e.id, project: { id: p.id }, tags: [{ id: t.id }] });
    expect(await te.restoreEntry(undoToken)).toMatchObject({ ok: false, code: "not_found" }); // single use
    expect(await linksOf(e.id)).toEqual([t.id]);
  });

  it("undo allows an archived project and tag, because it reproduces an existing state", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const p = await makeProject(wsA);
    const t = await makeTag(wsA, "arch");
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...times, projectId: p.id, tagIds: [t.id] }));
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    await db.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, p.id));
    await db.update(tags).set({ archivedAt: new Date() }).where(eq(tags.id, t.id));
    expect(unwrap(await te.restoreEntry(undoToken)).projectId).toBe(p.id);
    expect(await linksOf(e.id)).toEqual([t.id]);
  });

  it("a tag that is on an entry can't be deleted", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const t = await makeTag(wsA, "inuse");
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...times, tagIds: [t.id] }));
    // ON DELETE RESTRICT raises restrict_violation (23001); the 23503 of a missing target is what an insert gets.
    expect(await refusalOf(db.delete(tags).where(eq(tags.id, t.id)))).toMatchObject({ code: "23001", constraint_name: "time_entry_tags_tag_fk" });
    expect(await linksOf(e.id)).toEqual([t.id]);
  });

  it("a project that is on an entry can't be deleted: deleteProject answers in_use", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const p = await makeProject(wsA);
    await actAs(alice, wsA);
    unwrap(await te.createEntry({ ...times, projectId: p.id }));
    expect(await deleteProject({ workspace: { id: wsA }, role: "owner" }, p.id)).toMatchObject({ ok: false, error: "in_use" });
    expect(await db.select({ id: projects.id }).from(projects).where(eq(projects.id, p.id))).toHaveLength(1);
  });

  it("a project deleted between the check and the write comes back as 'Project not found.', not an error", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const p = await makeProject(wsA);
    await actAs(alice, wsA);
    await db.delete(projects).where(eq(projects.id, p.id));
    expect(await te.createEntry({ ...times, projectId: p.id })).toMatchObject({ ok: false, fieldErrors: { projectId: ["Project not found."] } });
  });

  it("deleting a workspace removes its entries, links, tags and projects", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const p = await makeProject(wsA);
    const t = await makeTag(wsA, "gone");
    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ ...times, projectId: p.id, tagIds: [t.id] }));
    await db.delete(schema.workspaces).where(eq(schema.workspaces.id, wsA));
    expect(await db.select().from(timeEntryTags).where(eq(timeEntryTags.timeEntryId, e.id))).toEqual([]);
    expect(await db.select().from(timeEntries).where(eq(timeEntries.id, e.id))).toEqual([]);
    expect(await db.select().from(tags).where(inArray(tags.id, [t.id]))).toEqual([]);
    expect(await db.select().from(projects).where(and(eq(projects.id, p.id)))).toEqual([]);
  });
});

describe("the previous app version on the migrated schema", () => {
  it("inserts, updates, selects and deletes time_entries with only the columns it knows", async () => {
    const { alice, wsA } = await twoWorkspaces();
    const [row] = await sql<{ id: string }[]>`
      insert into time_entries (workspace_id, user_id, description, started_at, ended_at, duration_seconds, billable, created_by)
      values (${wsA}, ${alice}, 'old app', '2026-12-01T09:00:00Z', '2026-12-01T10:00:00Z', 3600, true, ${alice}) returning id`;
    await sql`update time_entries set description = 'edited', billable = false where id = ${row!.id}`;
    const [read] = await sql<{ description: string }[]>`
      select id, workspace_id, user_id, description, started_at, ended_at, duration_seconds, billable, created_by, created_at, updated_at from time_entries where id = ${row!.id}`;
    expect(read).toMatchObject({ description: "edited" });
    expect(await sql`select 1 from time_entries where id = ${row!.id} and project_id is null`).toHaveLength(1);
    await sql`delete from time_entries where id = ${row!.id}`;
    expect(await sql`select 1 from time_entries where id = ${row!.id}`).toHaveLength(0);
  });
});

// CLK-433: an edit says which tags to add and remove, and they are applied to the tags the locked row has.
describe("changing the tags of an entry (CLK-433)", () => {
  /** A finished entry or a running timer of Alice's with these tags, and the write that changes them. */
  async function tagged(kind: "updateEntry" | "updateRunningTimer", workspaceId: string, tagIds: string[]) {
    const entry = kind === "updateEntry" ? unwrap(await te.createEntry({ ...times, tagIds })) : unwrap(await te.startTimer({ tagIds })).entry;
    const change = (tags: { add: string[]; remove: string[] }) => te[kind](entry.id, { tags });
    return { id: entry.id, change };
  }

  describe.each(["updateEntry", "updateRunningTimer"] as const)("%s", (kind) => {
    it("keeps both of two tags added at once", async () => {
      const { alice, wsA, tagA } = await twoWorkspaces();
      const [x, y] = [await makeTag(wsA, "x"), await makeTag(wsA, "y")];
      await actAs(alice, wsA);
      const e = await tagged(kind, wsA, [tagA.id]);

      const answers = await Promise.all([e.change({ add: [x.id], remove: [] }), e.change({ add: [y.id], remove: [] })]);

      expect(answers.map((a) => a.ok)).toEqual([true, true]);
      expect(await linksOf(e.id)).toEqual([tagA.id, x.id, y.id].sort());
    });

    it("removes only the tag it names, and succeeds when that one is already gone", async () => {
      const { alice, wsA, tagA } = await twoWorkspaces();
      const other = await makeTag(wsA, "kept");
      await actAs(alice, wsA);
      const e = await tagged(kind, wsA, [tagA.id, other.id]);

      unwrap(await e.change({ add: [], remove: [tagA.id] }));
      expect(await linksOf(e.id)).toEqual([other.id]);
      unwrap(await e.change({ add: [], remove: [tagA.id] }));
      expect(await linksOf(e.id)).toEqual([other.id]);
    });

    it("refuses another workspace's tag in `add` and writes nothing, and removing one changes nothing", async () => {
      const { alice, wsA, tagA, tagB } = await twoWorkspaces();
      await actAs(alice, wsA);
      const e = await tagged(kind, wsA, [tagA.id]);

      expect(await e.change({ add: [tagB.id], remove: [tagA.id] })).toMatchObject({ ok: false, code: "invalid", fieldErrors: { tagIds: ["Tag not found."] } });
      expect(await linksOf(e.id)).toEqual([tagA.id]);
      unwrap(await e.change({ add: [], remove: [tagB.id] }));
      expect(await linksOf(e.id)).toEqual([tagA.id]);
    });

    it("refuses a 51st tag, and takes one in place of another", async () => {
      const { alice, wsA } = await twoWorkspaces();
      const many = await db.insert(tags).values(Array.from({ length: 51 }, () => ({ workspaceId: wsA, name: `many-${++seq}` }))).returning({ id: tags.id });
      const [extra, ...full] = many.map((t) => t.id);
      await actAs(alice, wsA);
      const e = await tagged(kind, wsA, full);

      const message = "An entry can have at most 50 tags.";
      expect(await e.change({ add: [extra!], remove: [] })).toMatchObject({ ok: false, code: "invalid", error: message, fieldErrors: { tagIds: [message] } });
      expect(await linksOf(e.id)).toEqual([...full].sort());
      unwrap(await e.change({ add: [extra!], remove: [full[0]!] }));
      expect(await linksOf(e.id)).toEqual([extra!, ...full.slice(1)].sort());
    });
  });
});
