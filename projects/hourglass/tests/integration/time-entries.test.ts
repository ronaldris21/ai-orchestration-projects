// CLK-4: the time-entries server module against a throwaway database. The exported functions are called exactly as the
// app calls them; only getContext() is replaced, with a context built the way the real one is (resolveMembership).
import { and, eq, isNull, sql as dsql } from "drizzle-orm";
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

// Imported after the mock so the module under test sees the fake getContext.
const te = await import("@/server/time-entries");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { timeEntries } = schema;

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

async function addMember(workspaceId: string, userId: string, role: schema.WorkspaceRole) {
  await db.insert(schema.workspaceMembers).values({ workspaceId, userId, role });
}

/** Acts as `userId` with `workspaceId` as the session's active workspace, as getContext() would resolve it. */
async function actAs(userId: string, workspaceId: string): Promise<Context> {
  const m = await resolveMembership(db, userId, workspaceId);
  if (!m || m.workspace.id !== workspaceId) throw new Error("not a member");
  current.ctx = { user: { id: userId, name: "t", email: "t@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: "s" };
  return current.ctx;
}

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return r.value;
}

/** Moves an entry's start back by `seconds`, as if the timer had been running that long. */
async function backdate(id: string, seconds: number) {
  await db
    .update(timeEntries)
    .set({ startedAt: dsql`${timeEntries.startedAt} - make_interval(secs => ${seconds})` })
    .where(eq(timeEntries.id, id));
}

async function runningCount(userId: string) {
  const [row] = await db
    .select({ n: dsql<number>`count(*)::int` })
    .from(timeEntries)
    .where(and(eq(timeEntries.userId, userId), isNull(timeEntries.endedAt)));
  return row?.n ?? 0;
}

const iso = (s: string) => new Date(s);

describe("schema guarantees", () => {
  it("the partial unique index allows only one running entry per user, even across workspaces", async () => {
    const u = await makeUser("idx");
    const ws1 = await createWorkspace(db, u, "W1");
    const ws2 = await createWorkspace(db, u, "W2");
    await db.insert(timeEntries).values({ workspaceId: ws1, userId: u, startedAt: new Date() });
    const err = await db
      .insert(timeEntries)
      .values({ workspaceId: ws2, userId: u, startedAt: new Date() })
      .catch((e: unknown) => e);
    expect(String((err as { cause?: { constraint_name?: string } }).cause?.constraint_name)).toBe("time_entries_one_running_per_user");
    // Stopped entries don't count against it.
    await db.insert(timeEntries).values({ workspaceId: ws2, userId: u, startedAt: iso("2026-01-01T09:00:00Z"), endedAt: iso("2026-01-01T10:00:00Z"), durationSeconds: 3600 });
  });

  it("the check constraint rejects end <= start, a wrong duration, and a half-stopped row", async () => {
    const u = await makeUser("chk");
    const ws = await createWorkspace(db, u, "W");
    const base = { workspaceId: ws, userId: u, startedAt: iso("2026-01-01T09:00:00Z") };
    const bad = [
      // Durations inside 1..999h, so only the consistency check can be the one that fires.
      { ...base, endedAt: iso("2026-01-01T09:00:00Z"), durationSeconds: 1 },
      { ...base, endedAt: iso("2026-01-01T08:00:00Z"), durationSeconds: 3600 },
      { ...base, endedAt: iso("2026-01-01T10:00:00Z"), durationSeconds: 3599 },
      { ...base, endedAt: iso("2026-01-01T10:00:00Z"), durationSeconds: null },
      { ...base, endedAt: null, durationSeconds: 60 },
    ];
    for (const values of bad) {
      const err = await db
        .insert(timeEntries)
        .values(values)
        .catch((e: unknown) => e);
      expect((err as { cause?: { constraint_name?: string } }).cause?.constraint_name, JSON.stringify(values)).toBe("time_entries_stopped_consistent");
    }
  });
});

describe("timer", () => {
  it("start then stop sets ended_at and the exact duration", async () => {
    const u = await makeUser("timer");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);

    const { entry, previous } = unwrap(await te.startTimer({ description: "Writing", billable: true }));
    expect(previous).toBeNull();
    expect(entry).toMatchObject({ workspaceId: ws, userId: u, createdBy: u, description: "Writing", billable: true, endedAt: null, durationSeconds: null });
    expect(entry.startedAt.getMilliseconds()).toBe(0);
    expect((await te.getRunning())?.id).toBe(entry.id);

    await backdate(entry.id, 90);
    const stopped = unwrap(await te.stopTimer());
    expect(stopped.discarded).toBe(false);
    const { startedAt, endedAt, durationSeconds } = stopped.entry;
    expect(endedAt).not.toBeNull();
    expect(durationSeconds).toBe((endedAt!.getTime() - startedAt.getTime()) / 1000);
    expect(durationSeconds).toBeGreaterThanOrEqual(90);
    expect(durationSeconds).toBeLessThan(100);
    expect(await te.getRunning()).toBeNull();

    expect(await te.stopTimer()).toMatchObject({ ok: false, code: "not_found" });
  });

  it("a timer stopped within the second it started is discarded, not stored as zero length", async () => {
    const u = await makeUser("blink");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const { entry } = unwrap(await te.startTimer({}));
    // Pin the start to the current second so the stop lands in the same one, whatever the wall clock does.
    await db.update(timeEntries).set({ startedAt: dsql`date_trunc('second', clock_timestamp()) + interval '1 second'` }).where(eq(timeEntries.id, entry.id));
    const stopped = unwrap(await te.stopTimer());
    expect(stopped.discarded).toBe(true);
    expect(await db.select().from(timeEntries).where(eq(timeEntries.id, entry.id))).toEqual([]);
  });

  it("starting while a timer runs stops the old one at the new one's start instant", async () => {
    const u = await makeUser("switch");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const first = unwrap(await te.startTimer({ description: "first" })).entry;
    await backdate(first.id, 600);

    const { entry: second, previous } = unwrap(await te.startTimer({ description: "second" }));
    expect(previous?.discarded).toBe(false);
    expect(previous?.entry.id).toBe(first.id);
    expect(previous?.entry.endedAt?.getTime()).toBe(second.startedAt.getTime());
    expect(previous?.entry.durationSeconds).toBeGreaterThanOrEqual(600);
    expect(await runningCount(u)).toBe(1);
    expect((await te.getRunning())?.id).toBe(second.id);
  });

  it("starting in one workspace stops the user's timer running in another", async () => {
    const u = await makeUser("multi");
    const wsA = await createWorkspace(db, u, "A");
    const wsB = await createWorkspace(db, u, "B");
    await actAs(u, wsA);
    const inA = unwrap(await te.startTimer({ description: "in A" })).entry;
    await backdate(inA.id, 120);

    await actAs(u, wsB);
    expect(await te.getRunning()).toBeNull(); // getRunning is scoped to the current workspace
    const { entry: inB, previous } = unwrap(await te.startTimer({ description: "in B" }));
    expect(previous?.entry).toMatchObject({ id: inA.id, workspaceId: wsA });
    expect(previous?.entry.endedAt?.getTime()).toBe(inB.startedAt.getTime());
    expect(await runningCount(u)).toBe(1);
  });

  it("10 concurrent startTimer calls all succeed and leave exactly one running entry", async () => {
    for (let round = 1; round <= 3; round++) {
      const u = await makeUser(`race${round}`);
      const ws = await createWorkspace(db, u, "W");
      await actAs(u, ws);
      const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => te.startTimer({ description: `start ${i}` })));
      const rejected = results.filter((r) => r.status === "rejected");
      expect(rejected, `round ${round}: ${rejected.map((r) => String((r as PromiseRejectedResult).reason)).join("; ")}`).toEqual([]);
      const values = results.map((r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof te.startTimer>>>).value);
      expect(values.every((v) => v.ok)).toBe(true);
      expect(await runningCount(u)).toBe(1);
      // Every call but the first stopped (or discarded) exactly one predecessor: the starts were serialized.
      const previousIds = values.map((v) => (v.ok ? v.value.previous?.entry.id : undefined)).filter(Boolean);
      expect(previousIds).toHaveLength(9);
      expect(new Set(previousIds).size).toBe(9);
    }
  });
});

describe("manual entries, update, delete, restore", () => {
  it("createEntry stores a finished entry for the caller with its duration", async () => {
    const u = await makeUser("manual");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const e = unwrap(await te.createEntry({ description: "Call", startAt: "2026-12-01T09:00:00+01:00", endAt: "2026-12-01T09:45:30+01:00", billable: true }));
    expect(e).toMatchObject({ workspaceId: ws, userId: u, createdBy: u, description: "Call", billable: true, durationSeconds: 2730 });
    expect(e.startedAt.toISOString()).toBe("2026-12-01T08:00:00.000Z");
  });

  it("invalid input comes back as a validation result, never a thrown error", async () => {
    const u = await makeUser("invalid");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    expect(await te.createEntry({ startAt: "2026-12-01T10:00:00Z", endAt: "2026-12-01T09:00:00Z" })).toMatchObject({ ok: false, code: "invalid" });
    expect(await te.createEntry({ startAt: "2026-12-01T09:00:00", endAt: "2026-12-01T10:00:00" })).toMatchObject({ ok: false, code: "invalid" });
    expect(await te.startTimer({ description: "x".repeat(3001) })).toMatchObject({ ok: false, code: "invalid" });
    expect(await te.updateEntry("not-a-uuid", { description: "x" })).toMatchObject({ ok: false, code: "not_found" });
    expect(await te.deleteEntry("'; drop table time_entries; --")).toMatchObject({ ok: false, code: "not_found" });
  });

  it("updateEntry edits fields, recomputes the duration, and checks the range against the stored row", async () => {
    const u = await makeUser("update");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const e = unwrap(await te.createEntry({ startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z" }));
    const moved = unwrap(await te.updateEntry(e.id, { description: "Edited", endAt: "2026-12-01T11:00:00Z" }));
    expect(moved).toMatchObject({ description: "Edited", durationSeconds: 7200 });
    expect(await te.updateEntry(e.id, { startAt: "2026-12-01T12:00:00Z" })).toMatchObject({ ok: false, code: "invalid" });

    const running = unwrap(await te.startTimer({})).entry;
    expect(await te.updateEntry(running.id, { startAt: new Date(Date.now() + 3_600_000) })).toMatchObject({ ok: false, code: "invalid" });
    const earlier = new Date(running.startedAt.getTime() - 1800_000);
    expect(unwrap(await te.updateEntry(running.id, { startAt: earlier })).startedAt.getTime()).toBe(earlier.getTime());
    const stopped = unwrap(await te.updateEntry(running.id, { endAt: new Date(earlier.getTime() + 60_000) }));
    expect(stopped.durationSeconds).toBe(60);
    expect(await runningCount(u)).toBe(0);
  });

  it("refuses one new side that would make a shorter entry a day or longer, and writes nothing (CLK-418)", async () => {
    const u = await makeUser("stretch");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    // The sender still holds 12-04: the entry was moved to 12-01 since.
    const e = unwrap(await te.createEntry({ startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:30:00Z" }));
    const refused = { ok: false, code: "conflict", error: "This entry changed somewhere else. Reload and try again." };
    expect(await te.updateEntry(e.id, { endAt: "2026-12-04T11:00:00Z" })).toEqual(refused);
    expect(await te.updateEntry(e.id, { startAt: "2026-11-28T09:00:00Z", description: "not saved either" })).toEqual(refused);
    expect(await te.updateEntry(e.id, { endAt: "2026-12-02T09:00:00Z" })).toEqual(refused); // exactly 24 h
    const [row] = await db.select().from(timeEntries).where(eq(timeEntries.id, e.id));
    expect(row).toEqual(e);

    expect(unwrap(await te.updateEntry(e.id, { endAt: "2026-12-02T08:59:59Z" })).durationSeconds).toBe(86_399);
  });

  it("still saves a day or longer sent as both sides, on an entry that already is one, or on a running timer (CLK-418)", async () => {
    const u = await makeUser("long");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const e = unwrap(await te.createEntry({ startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z" }));
    expect(unwrap(await te.updateEntry(e.id, { startAt: e.startedAt, endAt: "2026-12-02T11:00:00Z" })).durationSeconds).toBe(26 * 3600);
    expect(unwrap(await te.updateEntry(e.id, { endAt: "2026-12-02T12:00:00Z" })).durationSeconds).toBe(27 * 3600);
    expect(unwrap(await te.updateEntry(e.id, { startAt: "2026-12-01T08:00:00Z" })).durationSeconds).toBe(28 * 3600);

    const running = unwrap(await te.startTimer({})).entry;
    const earlier = new Date(running.startedAt.getTime() - 30 * 3600_000);
    expect(unwrap(await te.updateEntry(running.id, { startAt: earlier })).startedAt).toEqual(earlier);
    expect(unwrap(await te.updateEntry(running.id, { endAt: running.startedAt })).durationSeconds).toBe(30 * 3600);
  });

  it("deleteEntry hands back an undo token that restoreEntry redeems once", async () => {
    const u = await makeUser("undo");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const e = unwrap(await te.createEntry({ description: "Oops", startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z" }));
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    expect(await te.deleteEntry(e.id)).toMatchObject({ ok: false, code: "not_found" });
    const restored = unwrap(await te.restoreEntry(undoToken));
    expect(restored).toMatchObject({ id: e.id, description: "Oops", durationSeconds: 3600, workspaceId: ws, userId: u });
    expect(await te.restoreEntry(undoToken)).toMatchObject({ ok: false, code: "not_found" });
  });
});

describe("permissions within a workspace", () => {
  it("a member can't touch a teammate's entry (not found); an admin and the owner can", async () => {
    const owner = await makeUser("owner");
    const admin = await makeUser("admin");
    const m1 = await makeUser("m1");
    const m2 = await makeUser("m2");
    const ws = await createWorkspace(db, owner, "Team");
    await addMember(ws, admin, "admin");
    await addMember(ws, m1, "member");
    await addMember(ws, m2, "member");

    await actAs(m1, ws);
    const e = unwrap(await te.createEntry({ description: "m1 work", startAt: "2026-12-02T09:00:00Z", endAt: "2026-12-02T10:00:00Z" }));
    const range = { from: "2026-12-02T00:00:00Z", to: "2026-12-03T00:00:00Z" };

    await actAs(m2, ws);
    expect(await te.updateEntry(e.id, { description: "hijacked" })).toEqual({ ok: false, code: "not_found", error: "Time entry not found." });
    expect(await te.deleteEntry(e.id)).toMatchObject({ ok: false, code: "not_found" });
    expect(unwrap(await te.listEntries({ ...range, userId: m1 }))).toEqual([]);
    expect(unwrap(await te.listEntries(range))).toEqual([]);
    // A member can't plant an entry for a teammate through restore either: restore takes a token, never a snapshot.
    expect(await te.restoreEntry({ ...e, id: crypto.randomUUID() })).toMatchObject({ ok: false, code: "not_found" });

    await actAs(admin, ws);
    expect(unwrap(await te.listEntries({ ...range, userId: m1 })).map((x) => x.id)).toEqual([e.id]);
    expect(unwrap(await te.updateEntry(e.id, { description: "fixed by admin" })).description).toBe("fixed by admin");

    await actAs(owner, ws);
    const { undoToken } = unwrap(await te.deleteEntry(e.id));
    expect(unwrap(await te.restoreEntry(undoToken))).toMatchObject({ id: e.id, userId: m1 });

    const [row] = await db.select().from(timeEntries).where(eq(timeEntries.id, e.id));
    expect(row).toMatchObject({ userId: m1, description: "fixed by admin" });
  });
});

describe("workspace isolation (IDOR)", () => {
  it("users of workspace B can't list, update, delete or restore workspace A's entries, even as owner", async () => {
    const alice = await makeUser("alice");
    const bob = await makeUser("bob");
    const wsA = await createWorkspace(db, alice, "Alice Co");
    const wsB = await createWorkspace(db, bob, "Bob Co");

    await actAs(alice, wsA);
    const e = unwrap(await te.createEntry({ description: "secret", startAt: "2026-12-03T09:00:00Z", endAt: "2026-12-03T10:00:00Z" }));
    const running = unwrap(await te.startTimer({ description: "alice running" })).entry;

    // Even with Alice's workspace as his "active" one, Bob's context resolves to his own workspace.
    expect((await resolveMembership(db, bob, wsA))?.workspace.id).toBe(wsB);
    const bobCtx = await actAs(bob, wsB);
    expect(bobCtx.role).toBe("owner");

    const range = { from: "2026-12-03T00:00:00Z", to: "2026-12-04T00:00:00Z" };
    expect(unwrap(await te.listEntries({ ...range, userId: alice }))).toEqual([]);
    for (const id of [e.id, running.id]) {
      expect(await te.updateEntry(id, { description: "pwned" })).toMatchObject({ ok: false, code: "not_found" });
      expect(await te.updateEntry(id, { endAt: "2026-12-31T00:00:00Z" })).toMatchObject({ ok: false, code: "not_found" });
      expect(await te.deleteEntry(id)).toMatchObject({ ok: false, code: "not_found" });
    }
    // Alice's entry replayed as a snapshot, and its id offered as a token: neither names a delete event.
    expect(await te.restoreEntry(e)).toMatchObject({ ok: false, code: "not_found" });
    expect(await te.restoreEntry(e.id)).toMatchObject({ ok: false, code: "not_found" });
    expect(await te.stopTimer()).toMatchObject({ ok: false, code: "not_found" });

    const rows = await db.select().from(timeEntries).where(eq(timeEntries.userId, alice));
    expect(rows.map((r) => [r.id, r.workspaceId, r.description, r.endedAt === null]).sort()).toEqual(
      [
        [e.id, wsA, "secret", false],
        [running.id, wsA, "alice running", true],
      ].sort(),
    );
  });
});

describe("listEntries", () => {
  it("returns only entries starting in [from, to), newest first", async () => {
    const u = await makeUser("list");
    const ws = await createWorkspace(db, u, "W");
    await actAs(u, ws);
    const make = (start: string, end: string) => te.createEntry({ description: start, startAt: start, endAt: end, confirmed: true }).then(unwrap);
    await make("2026-11-30T23:00:00Z", "2026-12-01T01:00:00Z"); // starts before the range (crosses into it)
    const a = await make("2026-12-01T00:00:00Z", "2026-12-01T00:30:00Z"); // exactly at from: included
    const b = await make("2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z");
    const c = await make("2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z");
    await make("2026-12-02T00:00:00Z", "2026-12-02T01:00:00Z"); // exactly at to: excluded

    const rows = unwrap(await te.listEntries({ from: "2026-12-01T00:00:00Z", to: "2026-12-02T00:00:00Z" }));
    expect(rows.map((r) => r.id)).toEqual([b.id, c.id, a.id]);

    expect(await te.listEntries({ from: "2026-12-02T00:00:00Z", to: "2026-12-01T00:00:00Z" })).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("999-hour limit and time floor (review probes on PR #5)", () => {
  const HOUR = 3_600_000;

  /** Asserts every timer operation still answers normally (no thrown error = no 500) for this caller. */
  async function timersStillWork(userId: string) {
    const started = unwrap(await te.startTimer({ description: "still works" })).entry;
    await backdate(started.id, 30);
    expect(unwrap(await te.stopTimer()).entry.durationSeconds).toBeGreaterThanOrEqual(30);
    expect(await runningCount(userId)).toBe(0);
  }

  it("a running timer's start can't move more than 999h back or before 2000; stop and start keep working", async () => {
    const u = await makeUser("backdate");
    const wsA = await createWorkspace(db, u, "A");
    const wsB = await createWorkspace(db, u, "B");
    await actAs(u, wsA);
    const run = unwrap(await te.startTimer({ description: "running" })).entry;

    const thousandHoursAgo = new Date(run.startedAt.getTime() - 1000 * HOUR);
    const tooFar = await te.updateEntry(run.id, { startAt: thousandHoursAgo });
    expect(tooFar).toMatchObject({ ok: false, code: "invalid", error: "A running timer can't be longer than 999 hours." });
    expect(await te.updateEntry(run.id, { startAt: "1926-05-01T00:00:00Z" })).toMatchObject({ ok: false, code: "invalid" });
    const [row] = await db.select().from(timeEntries).where(eq(timeEntries.id, run.id));
    expect(row?.startedAt.getTime()).toBe(run.startedAt.getTime());

    // 998 hours back is fine, and stopping it stores under 999 hours.
    const ok998 = unwrap(await te.updateEntry(run.id, { startAt: new Date(run.startedAt.getTime() - 998 * HOUR) }));
    const stopped = unwrap(await te.stopTimer()).entry;
    expect(stopped.id).toBe(ok998.id);
    expect(stopped.durationSeconds).toBeLessThanOrEqual(999 * 3600);

    await timersStillWork(u);
    await actAs(u, wsB);
    await timersStillWork(u);
  });

  it("a timer left running past 999h is stopped at its 999-hour mark, by stopTimer or by a start elsewhere", async () => {
    const u = await makeUser("forgotten");
    const wsA = await createWorkspace(db, u, "A");
    const wsB = await createWorkspace(db, u, "B");
    // Simulates a timer nobody stopped for 1000 hours (valid when started, too long now).
    const [old] = await db
      .insert(timeEntries)
      .values({ workspaceId: wsA, userId: u, startedAt: dsql`date_trunc('second', now()) - interval '1000 hours'` })
      .returning();
    await actAs(u, wsA);
    const stopped = unwrap(await te.stopTimer());
    expect(stopped.entry).toMatchObject({ id: old!.id, durationSeconds: 999 * 3600 });
    expect(stopped.entry.endedAt!.getTime() - old!.startedAt.getTime()).toBe(999 * HOUR);

    const [again] = await db
      .insert(timeEntries)
      .values({ workspaceId: wsA, userId: u, startedAt: dsql`date_trunc('second', now()) - interval '5000 hours'` })
      .returning();
    await actAs(u, wsB);
    const { previous } = unwrap(await te.startTimer({ description: "new" }));
    expect(previous?.entry).toMatchObject({ id: again!.id, durationSeconds: 999 * 3600 });
    expect(await runningCount(u)).toBe(1);
  });

  it("the database backstops reject a duration over 999h and a start before 2000", async () => {
    const u = await makeUser("backstop");
    const ws = await createWorkspace(db, u, "W");
    const cases: [Record<string, unknown>, string][] = [
      [{ startedAt: iso("2026-01-01T00:00:00Z"), endedAt: iso("2026-02-11T16:00:01Z"), durationSeconds: 999 * 3600 + 1 }, "time_entries_duration_max"],
      [{ startedAt: iso("1999-12-31T23:59:59Z") }, "time_entries_started_at_floor"],
    ];
    for (const [values, constraint] of cases) {
      const err = await db
        .insert(timeEntries)
        .values({ workspaceId: ws, userId: u, startedAt: new Date(), ...values })
        .catch((e: unknown) => e);
      expect((err as { cause?: { constraint_name?: string } }).cause?.constraint_name).toBe(constraint);
    }
  });
});
