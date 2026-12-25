// CLK-423: an add that is sent again (its answer was lost) stores one entry. The browser names the entry with an id;
// the server functions are called as the app calls them, with only getContext() replaced.
import { eq, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import type { Context } from "@/server/context";
import { createWorkspace, resolveMembership } from "@/server/workspaces";
import { untilBlockedBy } from "./helpers/barrier";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));

const te = await import("@/server/time-entries");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { timeEntries, timeEntryTags } = schema;

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl"); // getDb() inside the module reads this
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

/** Alice, in a fresh workspace of her own. */
async function alone() {
  const alice = await makeUser("once");
  const ws = await createWorkspace(db, alice, "Once Co");
  await actAs(alice, ws);
  return { alice, ws };
}

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return r.value;
}

const newAdd = () => ({ id: crypto.randomUUID(), description: "Call", startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z" });
const entriesIn = (workspaceId: string) => db.select().from(timeEntries).where(eq(timeEntries.workspaceId, workspaceId));
const ID_TAKEN = { ok: false, code: "conflict", error: "This entry wasn't added. Press again to add it." };

describe("a repeat of a stored add", () => {
  it("answers with the stored entry, stores nothing and asks nothing", async () => {
    const { ws } = await alone();
    // Another entry at the same time, so that the question would be asked if it came before the look for the repeat.
    unwrap(await te.createEntry({ ...newAdd(), description: "Already there" }));
    const add = newAdd();
    const first = unwrap(await te.createEntry({ ...add, confirmed: true }));
    expect(first.id).toBe(add.id);

    expect(await te.createEntry(add)).toEqual({ ok: true, value: first });
    expect(await te.createEntry({ ...add, confirmed: true })).toEqual({ ok: true, value: first });
    expect(await entriesIn(ws)).toHaveLength(2);
  });

  it("still succeeds when the project was archived between the two sends", async () => {
    const { ws } = await alone();
    const [project] = await db.insert(schema.projects).values({ workspaceId: ws, name: "Gone", color: "#3366cc" }).returning();
    const add = { ...newAdd(), projectId: project!.id };
    const first = unwrap(await te.createEntry(add));
    await db.update(schema.projects).set({ archivedAt: new Date() }).where(eq(schema.projects.id, project!.id));

    expect(await te.createEntry(add)).toEqual({ ok: true, value: first });
    expect(await entriesIn(ws)).toHaveLength(1);
  });

  it("is refused when the stored entry no longer has these times", async () => {
    const { ws } = await alone();
    const add = newAdd();
    unwrap(await te.createEntry(add));

    expect(await te.createEntry({ ...add, endAt: "2026-12-01T11:00:00Z", confirmed: true })).toEqual(ID_TAKEN);
    expect(await entriesIn(ws)).toMatchObject([{ id: add.id, durationSeconds: 3600 }]);
  });
});

it("two entries added on purpose with the same values are both stored", async () => {
  const { ws } = await alone();
  const values = { description: "Call", startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z" };
  unwrap(await te.createEntry({ ...values, id: crypto.randomUUID() }));
  const second = { ...values, id: crypto.randomUUID() };

  expect(await te.createEntry(second)).toMatchObject({ ok: false, code: "confirm" });
  unwrap(await te.createEntry({ ...second, confirmed: true }));
  expect(await entriesIn(ws)).toHaveLength(2);
});

describe("two sends of one add at once", () => {
  it("four of them store one entry, with its tag linked once, and all succeed", async () => {
    const { ws } = await alone();
    const [tag] = await db.insert(schema.tags).values({ workspaceId: ws, name: "once" }).returning();
    const add = { ...newAdd(), tagIds: [tag!.id] };

    const answers = await Promise.all([1, 2, 3, 4].map(() => te.createEntry(add)));

    expect(answers.map((r) => (r.ok ? r.value.id : r.error))).toEqual([add.id, add.id, add.id, add.id]);
    expect(await entriesIn(ws)).toHaveLength(1);
    expect(await db.select().from(timeEntryTags).where(eq(timeEntryTags.timeEntryId, add.id))).toHaveLength(1);
  });

  /**
   * Stores `add` in a transaction that stays open until a second send of it waits for that transaction, then commits or
   * rolls back. Returns the second send's answer.
   */
  async function secondDuringFirst(add: ReturnType<typeof newAdd>, firstRollsBack: boolean) {
    const inserted = Promise.withResolvers<number>();
    const gate = Promise.withResolvers<void>();
    const first = te.entryTransaction(async (writes) => {
      unwrap(await writes.create({ ...add, confirmed: true }));
      const [row] = await writes.tx.execute<{ pid: number }>(dsql`select pg_backend_pid() as pid`);
      inserted.resolve(row!.pid);
      await gate.promise;
      if (firstRollsBack) throw new Error("first send rolled back");
    });
    const settled = first.then(
      () => "committed",
      (err: Error) => err.message,
    );
    const pid = await Promise.race([inserted.promise, settled.then((s) => Promise.reject(new Error(`the first send ended early: ${s}`)))]);
    const second = te.createEntry(add);
    second.catch(() => {}); // awaited below
    await untilBlockedBy(sql, pid, 1);
    gate.resolve();
    expect(await settled).toBe(firstRollsBack ? "first send rolled back" : "committed");
    return second;
  }

  it("the second arrives while the first is still in its transaction: one entry, both succeed", async () => {
    const { ws } = await alone();
    const add = newAdd();

    expect(await secondDuringFirst(add, false)).toMatchObject({ ok: true, value: { id: add.id } });
    expect(await entriesIn(ws)).toHaveLength(1);
  });

  it("the first rolls back while the second waits: the second is stored", async () => {
    const { ws } = await alone();
    const add = newAdd();

    expect(await secondDuringFirst(add, true)).toMatchObject({ ok: true, value: { id: add.id } });
    expect(await entriesIn(ws)).toMatchObject([{ id: add.id, description: "Call" }]);
  });
});

describe("an id that names someone else's entry is never answered with it", () => {
  it("another person in the same workspace, the owner included", async () => {
    const { alice, ws } = await alone();
    const bob = await makeUser("bob");
    await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: bob, role: "member" });
    const alices = newAdd();
    unwrap(await te.createEntry(alices));

    await actAs(bob, ws);
    expect(await te.createEntry(alices)).toEqual(ID_TAKEN); // the whole answer: no field of Alice's entry
    const bobs = newAdd();
    unwrap(await te.createEntry(bobs));
    await actAs(alice, ws);
    expect(await te.createEntry({ ...bobs, confirmed: true })).toEqual(ID_TAKEN);
    expect((await entriesIn(ws)).map((e) => [e.id, e.userId])).toEqual(
      expect.arrayContaining([
        [alices.id, alice],
        [bobs.id, bob],
      ]),
    );
    expect(await entriesIn(ws)).toHaveLength(2);
  });

  it("the same person's other workspace, and a stranger's", async () => {
    const { alice, ws } = await alone();
    const add = newAdd();
    unwrap(await te.createEntry(add));
    const second = await createWorkspace(db, alice, "Second Co");
    await actAs(alice, second);
    expect(await te.createEntry(add)).toEqual(ID_TAKEN);

    const stranger = await alone();
    expect(await te.createEntry(add)).toEqual(ID_TAKEN);
    expect(await entriesIn(second)).toEqual([]);
    expect(await entriesIn(stranger.ws)).toEqual([]);
    expect(await entriesIn(ws)).toHaveLength(1);
  });
});
