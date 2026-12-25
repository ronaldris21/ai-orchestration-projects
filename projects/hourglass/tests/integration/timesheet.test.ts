// CLK-28: one timesheet cell edit, against the real database. The caller is the session's; the client says which day,
// project and value, and what it saw in the cell.
import { and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import type { Context } from "@/server/context";
import { createWorkspace, resolveMembership } from "@/server/workspaces";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));

const { saveTimesheetCell } = await import("@/server/timesheet");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

const T = (iso: string) => new Date(iso);
const DAY = "2026-03-10";

async function makeCaller(workspace?: string) {
  const userId = crypto.randomUUID();
  await db.insert(schema.user).values({ id: userId, name: "u", email: `ts-${userId.slice(0, 8)}@example.test`, timezone: "UTC" });
  const workspaceId = workspace ?? (await createWorkspace(db, userId, "W"));
  if (workspace) await db.insert(schema.workspaceMembers).values({ workspaceId, userId, role: "member" });
  const m = await resolveMembership(db, userId, workspaceId);
  if (!m) throw new Error("no membership");
  const ctx: Context = { user: { id: userId, name: "u", email: "u@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: "s" };
  current.ctx = ctx;
  return { userId, workspaceId, ctx };
}
type Me = { userId: string; workspaceId: string };

async function makeProject({ workspaceId }: Me, values: Partial<typeof schema.projects.$inferInsert> = {}) {
  const [p] = await db.insert(schema.projects).values({ workspaceId, name: `P ${crypto.randomUUID().slice(0, 8)}`, color: "#2563eb", ...values }).returning();
  return p!.id;
}

async function add({ userId, workspaceId }: Me, start: string, end: string | null, projectId: string | null) {
  const [e] = await db
    .insert(schema.timeEntries)
    .values({ userId, workspaceId, projectId, startedAt: T(start), endedAt: end ? T(end) : null, durationSeconds: end ? (T(end).getTime() - T(start).getTime()) / 1000 : null })
    .returning();
  return e!.id;
}

const entries = ({ userId }: Me) =>
  db.select().from(schema.timeEntries).where(eq(schema.timeEntries.userId, userId)).orderBy(asc(schema.timeEntries.startedAt), asc(schema.timeEntries.id));

const seen = (ids: string[] = [], seconds = 0) => ({ ids, seconds });
const save = (projectId: string | null, value: string, was = seen(), extra: { date?: string; confirmed?: boolean } = {}) =>
  saveTimesheetCell({ date: DAY, projectId, value, seen: was, ...extra });

describe("saveTimesheetCell", () => {
  it("creates one entry at 09:00 with the project's billable default, then places the next one after it", async () => {
    const me = await makeCaller();
    const a = await makeProject(me, { billableByDefault: true });
    const b = await makeProject(me, { billableByDefault: false });
    expect(await save(a, "2")).toMatchObject({ ok: true });
    expect(await save(b, "1:30")).toMatchObject({ ok: true });
    const rows = await entries(me);
    expect(rows.map((r) => [r.projectId, r.startedAt.toISOString(), r.durationSeconds, r.billable])).toEqual([
      [a, "2026-03-10T09:00:00.000Z", 7200, true],
      [b, "2026-03-10T11:00:00.000Z", 5400, false],
    ]);
  });

  it("changes the only entry's duration and keeps its start", async () => {
    const me = await makeCaller();
    const p = await makeProject(me);
    const id = await add(me, "2026-03-10T14:00:00Z", "2026-03-10T15:00:00Z", p);
    expect(await save(p, "2:30", seen([id], 3600))).toMatchObject({ ok: true });
    const [row] = await entries(me);
    expect([row!.id, row!.startedAt.toISOString(), row!.endedAt!.toISOString(), row!.durationSeconds]).toEqual([id, "2026-03-10T14:00:00.000Z", "2026-03-10T16:30:00.000Z", 9000]);
  });

  it("lets the only entry's cell be typed as a day or longer (CLK-418)", async () => {
    const me = await makeCaller();
    const p = await makeProject(me);
    const id = await add(me, "2026-03-10T14:00:00Z", "2026-03-10T15:00:00Z", p);
    expect(await save(p, "25", seen([id], 3600), { confirmed: true })).toMatchObject({ ok: true });
    const [row] = await entries(me);
    expect([row!.startedAt.toISOString(), row!.durationSeconds]).toEqual(["2026-03-10T14:00:00.000Z", 25 * 3600]);
  });

  it("adds an entry for the difference in a cell with several, and refuses a smaller value", async () => {
    const me = await makeCaller();
    const p = await makeProject(me);
    const ids = [await add(me, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", p), await add(me, "2026-03-10T11:00:00Z", "2026-03-10T12:00:00Z", p)];
    expect(await save(p, "1", seen(ids, 7200))).toEqual({ ok: false, code: "invalid", error: "This day has 2 entries, so edit them in the tracker." });
    expect(await entries(me)).toHaveLength(2);
    expect(await save(p, "3", seen(ids, 7200))).toMatchObject({ ok: true });
    const rows = await entries(me);
    expect(rows).toHaveLength(3);
    expect([rows[2]!.startedAt.toISOString(), rows[2]!.durationSeconds]).toEqual(["2026-03-10T12:00:00.000Z", 3600]);
  });

  it("deletes the only entry of a cleared cell and answers the undo token", async () => {
    const me = await makeCaller();
    const p = await makeProject(me);
    const id = await add(me, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", p);
    const r = await save(p, "", seen([id], 3600));
    expect(r).toMatchObject({ ok: true, value: { undoToken: expect.any(String) } });
    expect(await entries(me)).toEqual([]);
    const [tombstone] = await db.select().from(schema.timeEntryTombstones).where(eq(schema.timeEntryTombstones.entryId, id));
    expect(tombstone!.userId).toBe(me.userId);
  });

  it("asks before an overlap and saves only once confirmed", async () => {
    const me = await makeCaller();
    const p = await makeProject(me);
    const id = await add(me, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", p);
    await add(me, "2026-03-10T10:00:00Z", "2026-03-10T11:00:00Z", null);
    expect(await save(p, "3", seen([id], 3600))).toMatchObject({ ok: false, code: "confirm", concerns: { future: false, overlap: { count: 1 } } });
    expect((await entries(me))[0]!.durationSeconds).toBe(3600);
    expect(await save(p, "3", seen([id], 3600), { confirmed: true })).toMatchObject({ ok: true });
    expect((await entries(me))[0]!.durationSeconds).toBe(10800);
  });

  it("asks before creating an entry that starts after now", async () => {
    const me = await makeCaller();
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    expect(await save(null, "1", seen(), { date: tomorrow })).toMatchObject({ ok: false, code: "confirm", concerns: { future: true } });
    expect(await entries(me)).toEqual([]);
  });

  it("asks when the new entry would overlap a running timer", async () => {
    const me = await makeCaller();
    // Running since two days ago, so it covers yesterday, whose 09:00 is in the past at any time of day.
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await add(me, new Date(Date.now() - 2 * 86_400_000).toISOString(), null, null);
    expect(await save(null, "1", seen(), { date: yesterday })).toMatchObject({ ok: false, code: "confirm", concerns: { overlap: { count: 1 } } });
  });

  it("writes nothing when the cell changed since the client saw it", async () => {
    const me = await makeCaller();
    const p = await makeProject(me);
    const id = await add(me, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", p);
    for (const stale of [seen(), seen([id], 1800), seen([crypto.randomUUID()], 3600)]) {
      expect(await save(p, "5", stale)).toMatchObject({ ok: false, code: "conflict" });
    }
    const [row] = await entries(me);
    expect(row!.durationSeconds).toBe(3600);
    expect(await entries(me)).toHaveLength(1);
  });

  it("does not stack two entries at 09:00 when two cells of a day are saved at once", async () => {
    const me = await makeCaller();
    const projects = [await makeProject(me), await makeProject(me), await makeProject(me)];
    const results = await Promise.all(projects.map((p) => save(p, "1")));
    expect(results.map((r) => r.ok)).toEqual([true, true, true]);
    expect((await entries(me)).map((r) => r.startedAt.toISOString())).toEqual(["2026-03-10T09:00:00.000Z", "2026-03-10T10:00:00.000Z", "2026-03-10T11:00:00.000Z"]);
  });

  it("rejects a project of another workspace, and an archived one, with nothing written", async () => {
    const other = await makeCaller();
    const foreign = await makeProject(other);
    const me = await makeCaller();
    expect(await save(foreign, "1")).toMatchObject({ ok: false, code: "invalid", error: "Project not found." });
    const archived = await makeProject(me, { archivedAt: new Date() });
    expect(await save(archived, "1")).toMatchObject({ ok: false, code: "invalid", error: "This project is archived." });
    expect(await entries(me)).toEqual([]);
    expect(await entries(other)).toEqual([]);
  });

  it("never touches another user's entries, even for an owner looking at a shared project", async () => {
    const owner = await makeCaller();
    const p = await makeProject(owner);
    const member = await makeCaller(owner.workspaceId);
    const theirs = await add(member, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", p);
    current.ctx = owner.ctx;

    // Naming the member's entry as seen is a stale cell for the owner, not a handle on it.
    expect(await save(p, "", seen([theirs], 3600))).toMatchObject({ ok: false, code: "conflict" });
    expect(await save(p, "4")).toMatchObject({ ok: true });
    const [untouched] = await db.select().from(schema.timeEntries).where(and(eq(schema.timeEntries.id, theirs), eq(schema.timeEntries.userId, member.userId)));
    expect(untouched!.durationSeconds).toBe(3600);
    expect(await entries(member)).toHaveLength(1);
    // The member's hour does not push the owner's start either.
    expect((await entries(owner)).map((r) => r.startedAt.toISOString())).toEqual(["2026-03-10T09:00:00.000Z"]);
  });

  it("reads the cell in the caller's duration format, so the value it shows typed back writes nothing", async () => {
    const me = await makeCaller();
    const p = await makeProject(me);
    // 1:20:35: "1.34" in decimal, where typing it back changes nothing; "1:21" compact, where 1.34 h would be 1:20.
    const id = await add(me, "2026-03-10T09:00:00Z", "2026-03-10T10:20:35Z", p);
    current.ctx = { ...me.ctx, user: { ...me.ctx.user, prefs: { ...DEFAULT_PREFERENCES, durationFormat: "decimal" } } };
    expect(await save(p, "1.34", seen([id], 4835))).toMatchObject({ ok: true });
    expect((await entries(me))[0]!.durationSeconds).toBe(4835);
    current.ctx = me.ctx;
    expect(await save(p, "1.34", seen([id], 4835))).toMatchObject({ ok: true });
    expect((await entries(me))[0]!.durationSeconds).toBe(4824);
  });

  it("leaves the caller's own entries in another workspace out of the cell", async () => {
    const me = await makeCaller();
    const elsewhere = await createWorkspace(db, me.userId, "Elsewhere");
    const theirs = await add({ userId: me.userId, workspaceId: elsewhere }, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z", null);
    expect(await save(null, "2")).toMatchObject({ ok: true });
    expect((await entries(me)).map((r) => [r.workspaceId, r.durationSeconds])).toEqual(
      expect.arrayContaining([
        [elsewhere, 3600],
        [me.workspaceId, 7200],
      ]),
    );
    expect(await save(null, "", seen([theirs], 3600))).toMatchObject({ ok: false, code: "conflict" });
  });

  it("parses its input before touching anything", async () => {
    await makeCaller();
    const bad: unknown[] = [null, {}, { date: "2026-13-01", projectId: null, value: "1", seen: seen() }, { date: DAY, projectId: "x", value: "1", seen: seen() }, { date: DAY, projectId: null, value: "1".repeat(41), seen: seen() }, { date: DAY, projectId: null, value: "1", seen: seen(), userId: "someone" }];
    for (const input of bad) expect(await saveTimesheetCell(input)).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("a cell on a clock-change day holds exactly the typed duration (CLK-321)", () => {
  const inNewYork = async () => {
    const me = await makeCaller();
    me.ctx.user.timezone = "America/New_York";
    return me;
  };
  const stored = async (me: Me) => (await entries(me)).map((r) => [r.startedAt.toISOString(), r.endedAt!.toISOString(), r.durationSeconds]);

  it.each([
    ["spring", "2026-03-08", "2026-03-08T13:00:00.000Z", "2026-03-09T09:00:00.000Z"],
    ["autumn", "2026-11-01", "2026-11-01T14:00:00.000Z", "2026-11-02T10:00:00.000Z"],
  ])("creating, %s", async (_, date, start, end) => {
    const me = await inNewYork();
    const p = await makeProject(me);
    expect(await save(p, "20", seen(), { date })).toMatchObject({ ok: true });
    expect(await stored(me)).toEqual([[start, end, 72_000]]);
  });

  it.each([
    ["spring", "2026-03-08", "2026-03-08T06:00:00.000Z", "2026-03-08T09:00:00.000Z"],
    ["autumn", "2026-11-01", "2026-11-01T05:30:00.000Z", "2026-11-01T08:30:00.000Z"],
  ])("changing the only entry over the change, %s", async (_, date, start, end) => {
    const me = await inNewYork();
    const p = await makeProject(me);
    const id = await add(me, start, new Date(Date.parse(start) + 3_600_000).toISOString(), p);
    expect(await save(p, "3", seen([id], 3600), { date })).toMatchObject({ ok: true });
    expect(await stored(me)).toEqual([[start, end, 10_800]]);
  });
});
