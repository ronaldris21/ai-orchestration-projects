// CLK-29: an owner or admin opens and edits a teammate's timesheet. Only the session is stubbed here: getContext runs for
// real, so the role and workspace of every request are read from the database as they are at that moment.
import { AsyncLocalStorage } from "node:async_hooks";
import { and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { createWorkspace } from "@/server/workspaces";

type Caller = { userId: string; workspaceId: string };
const session = vi.hoisted(() => ({ read: (): unknown => null }));
vi.mock("@/server/auth", () => ({ getAuth: () => ({ api: { getSession: async () => session.read() } }) }));
// Every request comes from a page that shows the workspace its session is in, unless a test says what it shows.
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-action-workspace": shown ?? (requests.getStore() ?? signedIn).workspaceId }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

const { readTimesheet, saveTimesheetCell } = await import("@/server/timesheet");
const { restoreEntry } = await import("@/server/time-entries");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

const requests = new AsyncLocalStorage<Caller>();
let signedIn: Caller;
let shown: string | undefined;
session.read = () => {
  const { userId, workspaceId } = requests.getStore() ?? signedIn;
  return { user: users.get(userId), session: { id: "s", activeWorkspaceId: workspaceId } };
};
const users = new Map<string, typeof schema.user.$inferSelect>();

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterEach(() => void (shown = undefined));
afterAll(async () => {
  await sql.end();
});

const T = (iso: string) => new Date(iso);
const WEEK = "2026-03-09";
const DAY = "2026-03-10";

async function person(name: string, timezone = "UTC") {
  const id = crypto.randomUUID();
  const [row] = await db.insert(schema.user).values({ id, name, email: `tt-${id.slice(0, 8)}@example.test`, timezone }).returning();
  users.set(id, row!);
  return id;
}

async function join(workspaceId: string, role: "admin" | "member", name: string, timezone?: string): Promise<Caller> {
  const userId = await person(name, timezone);
  await db.insert(schema.workspaceMembers).values({ workspaceId, userId, role });
  return { userId, workspaceId };
}

/** A workspace with an owner, an admin and two members; `sam` is in New York, everyone else in UTC. */
async function team() {
  const userId = await person("Olga Owner");
  const workspaceId = await createWorkspace(db, userId, "W");
  return {
    owner: { userId, workspaceId },
    admin: await join(workspaceId, "admin", "Ada Admin"),
    sam: await join(workspaceId, "member", "Sam Member", "America/New_York"),
    kim: await join(workspaceId, "member", "Kim Member"),
  };
}

const membership = ({ userId, workspaceId }: Caller) => and(eq(schema.workspaceMembers.userId, userId), eq(schema.workspaceMembers.workspaceId, workspaceId));

async function add({ userId, workspaceId }: Caller, start: string, end: string, description = "") {
  const [e] = await db
    .insert(schema.timeEntries)
    .values({ userId, workspaceId, createdBy: userId, description, startedAt: T(start), endedAt: T(end), durationSeconds: (T(end).getTime() - T(start).getTime()) / 1000 })
    .returning();
  return e!.id;
}

const entries = ({ workspaceId }: Caller) =>
  db.select().from(schema.timeEntries).where(eq(schema.timeEntries.workspaceId, workspaceId)).orderBy(asc(schema.timeEntries.startedAt), asc(schema.timeEntries.id));

const seen = (ids: string[] = [], seconds = 0) => ({ ids, seconds });
const save = (memberId: string, value: string, was = seen(), extra: { confirmed?: boolean } = {}) =>
  saveTimesheetCell({ date: DAY, projectId: null, memberId, value, seen: was, ...extra });
const open = (member?: string) => readTimesheet({ week: WEEK, member });
const NOT_FOUND = { ok: false, code: "not_found", error: "Member not found." };

describe("a member", () => {
  it("has nobody to pick and opens only their own week", async () => {
    const { owner, sam, kim } = await team();
    await add(owner, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z");
    signedIn = sam;
    expect(await open()).toMatchObject({ teammate: null, teammates: null });
    expect(await open(sam.userId)).toMatchObject({ teammate: null, teammates: null });
    for (const id of [owner.userId, kim.userId, crypto.randomUUID()]) expect(await open(id)).toBeNull();
  });

  it("can't add, change or clear a teammate's time", async () => {
    const { owner, sam, kim } = await team();
    const id = await add(owner, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z");
    signedIn = sam;
    for (const target of [owner.userId, kim.userId]) expect(await save(target, "2")).toEqual(NOT_FOUND);
    expect(await save(owner.userId, "2", seen([id], 3600))).toEqual(NOT_FOUND);
    expect(await save(owner.userId, "", seen([id], 3600))).toEqual(NOT_FOUND);
    expect((await entries(sam)).map((e) => [e.id, e.durationSeconds])).toEqual([[id, 3600]]);
  });
});

describe("another workspace", () => {
  it("is not found in either direction, for owners too", async () => {
    const here = await team();
    const there = await team();
    const id = await add(there.sam, "2026-03-10T14:00:00Z", "2026-03-10T15:00:00Z");
    for (const caller of [here.owner, here.admin, here.sam]) {
      signedIn = caller;
      for (const target of [there.sam.userId, there.owner.userId]) {
        expect(await open(target)).toBeNull();
        expect(await save(target, "2")).toEqual(NOT_FOUND);
        expect(await save(target, "", seen([id], 3600))).toEqual(NOT_FOUND);
      }
    }
    expect(await entries(here.owner)).toEqual([]);
    expect((await entries(there.owner)).map((e) => [e.id, e.durationSeconds])).toEqual([[id, 3600]]);
  });
});

describe("a manager who loses the right", () => {
  const demote = (who: Caller) => db.update(schema.workspaceMembers).set({ role: "member" }).where(membership(who));
  const remove = (who: Caller) => db.delete(schema.workspaceMembers).where(membership(who));

  it.each([
    ["demoted", demote],
    ["removed", remove],
  ])("is refused on the next request once %s", async (how, lose) => {
    const { admin, sam } = await team();
    // Removed from here, the session falls back to the admin's other workspace, where Sam is nobody.
    const own = await createWorkspace(db, admin.userId, "Own");
    signedIn = admin;
    expect(await open(sam.userId)).toMatchObject({ teammate: { userId: sam.userId } });
    expect(await save(sam.userId, "1")).toMatchObject({ ok: true });
    const [kept] = await entries(sam);
    await lose(admin);
    if (how === "removed") {
      // A page that still shows the workspace they were removed from reads nothing (CLK-379); one drawn since shows theirs.
      await expect(open(sam.userId)).rejects.toMatchObject({ digest: "WORKSPACE_CHANGED" });
      shown = own;
    }
    expect(await open(sam.userId)).toBeNull();
    expect(await save(sam.userId, "3", seen([kept!.id], 3600))).toEqual(NOT_FOUND);
    expect((await entries(sam)).map((e) => e.durationSeconds)).toEqual([3600]);
  });

  it("finds no timesheet for someone who was removed, although their entries stay", async () => {
    const { owner, sam } = await team();
    await add(sam, "2026-03-10T14:00:00Z", "2026-03-10T15:00:00Z");
    await remove(sam);
    signedIn = owner;
    expect(await open(sam.userId)).toBeNull();
    expect(await save(sam.userId, "1")).toEqual(NOT_FOUND);
    expect(await entries(owner)).toHaveLength(1);
  });
});

describe("an owner or admin", () => {
  it("is offered every other member of the workspace", async () => {
    const { owner, admin, sam, kim } = await team();
    signedIn = admin;
    const view = await open();
    expect(view).toMatchObject({ teammate: null });
    expect(view!.teammates!.map((m) => m.userId).sort()).toEqual([owner.userId, sam.userId, kim.userId].sort());
  });

  it("adds time that belongs to the member, created by the admin, at 09:00 where the member is", async () => {
    const { admin, sam } = await team();
    const [project] = await db.insert(schema.projects).values({ workspaceId: admin.workspaceId, name: "P", color: "#2563eb", billableByDefault: true }).returning();
    signedIn = admin;
    expect(await saveTimesheetCell({ date: DAY, projectId: project!.id, memberId: sam.userId, value: "1", seen: seen() })).toMatchObject({ ok: true });
    const rows = await entries(sam);
    expect(rows.map((r) => [r.userId, r.createdBy, r.startedAt.toISOString(), r.durationSeconds, r.billable])).toEqual([
      [sam.userId, admin.userId, "2026-03-10T13:00:00.000Z", 3600, true],
    ]);
  });

  it("is asked about an overlap with the member's time, and not with their own", async () => {
    const { owner, sam } = await team();
    await add(owner, "2026-03-10T13:00:00Z", "2026-03-10T14:00:00Z", "the owner's");
    signedIn = owner;
    // The owner's hour is at the same instant, and Sam's cell saves without a question.
    expect(await save(sam.userId, "1")).toMatchObject({ ok: true });
    const [first] = (await entries(sam)).filter((e) => e.userId === sam.userId);
    const call = await add(sam, "2026-03-10T14:00:00Z", "2026-03-10T15:00:00Z", "Sam's call");
    const was = seen([first!.id, call], 7200);
    expect(await save(sam.userId, "3", was)).toMatchObject({ ok: true });
    const added = (await entries(sam)).find((e) => e.userId === sam.userId && e.id !== first!.id && e.id !== call)!;
    expect(added.startedAt.toISOString()).toBe("2026-03-10T15:00:00.000Z");
    await db.delete(schema.timeEntries).where(eq(schema.timeEntries.id, added.id));
    const [project] = await db.insert(schema.projects).values({ workspaceId: sam.workspaceId, name: "Q", color: "#2563eb" }).returning();
    await db.update(schema.timeEntries).set({ projectId: project!.id }).where(eq(schema.timeEntries.id, call));
    // Two hours from 13:00Z run into Sam's call, now in another row.
    expect(await save(sam.userId, "2", seen([first!.id], 3600))).toMatchObject({ ok: false, code: "confirm", concerns: { overlap: { count: 1, entries: [{ description: "Sam's call" }] } } });
    expect(await save(sam.userId, "2", seen([first!.id], 3600), { confirmed: true })).toMatchObject({ ok: true });
  });

  it("changes and clears the member's entry, and undo gives it back to the member", async () => {
    const { admin, sam } = await team();
    const id = await add(sam, "2026-03-10T14:00:00Z", "2026-03-10T15:00:00Z");
    signedIn = admin;
    expect(await save(sam.userId, "2", seen([id], 3600))).toMatchObject({ ok: true });
    expect((await entries(sam))[0]).toMatchObject({ id, userId: sam.userId, createdBy: sam.userId, durationSeconds: 7200 });
    const cleared = await save(sam.userId, "", seen([id], 7200));
    expect(cleared).toMatchObject({ ok: true, value: { undoToken: expect.any(String) } });
    expect(await entries(sam)).toEqual([]);
    expect(await restoreEntry((cleared as { value: { undoToken: string } }).value.undoToken)).toMatchObject({ ok: true });
    expect((await entries(sam))[0]).toMatchObject({ id, userId: sam.userId, createdBy: sam.userId });
  });

  it("reads the member's entries only, on the member's days", async () => {
    const { owner, sam } = await team();
    // Sunday 8 March, 23:00 in New York: already Monday in the owner's zone, but not in Sam's week.
    await add(sam, "2026-03-09T03:00:00Z", "2026-03-09T03:30:00Z");
    // Sunday 15 March, 23:00 in New York: in Sam's week, although it is Monday in UTC.
    const late = await add(sam, "2026-03-16T03:00:00Z", "2026-03-16T03:30:00Z");
    await add(owner, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z");
    signedIn = owner;
    const view = await open(sam.userId);
    expect(view).toMatchObject({ teammate: { userId: sam.userId, name: "Sam Member" }, timeZone: "America/New_York" });
    expect(view!.entries.map((e) => e.id)).toEqual([late]);
    expect(view!.dates).toEqual(["2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14", "2026-03-15"]);
  });

  it("never stacks two entries at 09:00 when the member saves the same day at the same time", async () => {
    const { owner, sam } = await team();
    const made = await db
      .insert(schema.projects)
      .values(["A", "B"].map((name) => ({ workspaceId: owner.workspaceId, name, color: "#2563eb" })))
      .returning();
    const cell = (projectId: string, memberId?: string) => saveTimesheetCell({ date: DAY, projectId, memberId, value: "1", seen: seen() });
    const results = await Promise.all([requests.run(owner, () => cell(made[0]!.id, sam.userId)), requests.run(sam, () => cell(made[1]!.id))]);
    expect(results.map((r) => r.ok)).toEqual([true, true]);
    expect((await entries(sam)).map((r) => r.startedAt.toISOString())).toEqual(["2026-03-10T13:00:00.000Z", "2026-03-10T14:00:00.000Z"]);
  });

  it("answers not found to a member parameter that is not a single id", async () => {
    const { owner, sam } = await team();
    signedIn = owner;
    for (const member of ["", [sam.userId, sam.userId], "x".repeat(201)]) expect(await readTimesheet({ week: WEEK, member })).toBeNull();
  });
});
