import { and, eq, isNull, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import * as schema from "@/db/schema";
import type { Context } from "@/server/context";
import { createWorkspace, resolveMembership } from "@/server/workspaces";

// Each "session" is one signed-in tab: the server only sees whichever context the current call runs under.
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

async function session(userId: string, workspaceId: string): Promise<Context> {
  const m = await resolveMembership(db, userId, workspaceId);
  if (!m || m.workspace.id !== workspaceId) throw new Error("not a member");
  return { user: { id: userId, name: "t", email: "t@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: crypto.randomUUID() };
}

async function as<T>(ctx: Context, fn: () => Promise<T>): Promise<T> {
  current.ctx = ctx;
  return fn();
}

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return r.value;
}

async function entriesOf(userId: string) {
  return db.select().from(timeEntries).where(eq(timeEntries.userId, userId)).orderBy(timeEntries.createdAt);
}

async function runningOf(userId: string) {
  return db.select().from(timeEntries).where(and(eq(timeEntries.userId, userId), isNull(timeEntries.endedAt)));
}

async function backdate(id: string, seconds: number) {
  await db
    .update(timeEntries)
    .set({ startedAt: dsql`${timeEntries.startedAt} - make_interval(secs => ${seconds})` })
    .where(eq(timeEntries.id, id));
}

async function freelancer(label: string) {
  const u = await makeUser(label);
  const ws = await createWorkspace(db, u, `${label} Co`);
  return { u, ws, tabA: await session(u, ws), tabB: await session(u, ws) };
}

describe("a description is written only over one the sender names (CLK-483)", () => {
  async function running(description: string) {
    const { u, tabA } = await freelancer(`desc-${crypto.randomUUID().slice(0, 8)}`);
    const entry = unwrap(await as(tabA, () => te.startTimer({ description }, { expectRunning: null }))).entry;
    const write = (next: string, over?: string[]) => as(tabA, () => te.updateRunningTimer(entry.id, { description: next }, over));
    const stored = async () => (await runningOf(u))[0]!.description;
    return { write, stored };
  }

  it("refuses over another one, says which it is and writes nothing", async () => {
    const { write, stored } = await running("Theirs");
    expect(await write("Mine", ["Deep work", "Deep wo"])).toMatchObject({ ok: false, code: "conflict", description: "Theirs" });
    expect(await stored()).toBe("Theirs");
  });

  it("writes over any of the named ones, compared as a description is stored", async () => {
    const { write, stored } = await running("Deep work");
    expect((await write("Mine", ["gone", "  Deep work "])).ok).toBe(true);
    expect(await stored()).toBe("Mine");
  });

  it("is content when the text is there already", async () => {
    const { write } = await running("Mine");
    expect((await write(" Mine ", ["Deep work"])).ok).toBe(true);
  });

  it("writes over anything when the sender names none", async () => {
    const { write, stored } = await running("Theirs");
    expect((await write("Mine")).ok).toBe(true);
    expect(await stored()).toBe("Mine");
  });

  it("compares a stored text that was never normalised the same way", async () => {
    const { write, stored } = await running("Deep work");
    await db.update(timeEntries).set({ description: "  Imported  " }).where(eq(timeEntries.description, "Deep work"));
    expect((await write("Mine", ["Imported"])).ok).toBe(true);
    expect(await stored()).toBe("Mine");
  });

  it("names an empty one too", async () => {
    const { write, stored } = await running("Theirs");
    expect((await write("Mine", [""])).ok).toBe(false);
    expect(await stored()).toBe("Theirs");
  });
});

describe("start and stop act on the timer the tab saw (two sessions)", () => {
  it("a stale tab's stop can't stop the newer timer another tab started", async () => {
    const { u, tabA, tabB } = await freelancer("stale-stop");
    const first = unwrap(await as(tabA, () => te.startTimer({ description: "first" }, { expectRunning: null }))).entry;
    await backdate(first.id, 60);
    // Tab A switches to a new timer. Tab B still shows `first`.
    const second = unwrap(await as(tabA, () => te.startTimer({ description: "second" }, { expectRunning: first.id }))).entry;

    const r = await as(tabB, () => te.stopTimer({ id: first.id }));
    expect(r).toMatchObject({ ok: false, code: "conflict" });
    expect((await runningOf(u)).map((e) => e.id)).toEqual([second.id]);
  });

  it("a stale tab's start can't stop the timer another tab started", async () => {
    const { u, tabA, tabB } = await freelancer("stale-start");
    const running = unwrap(await as(tabA, () => te.startTimer({ description: "running" }, { expectRunning: null }))).entry;

    const r = await as(tabB, () => te.startTimer({ description: "from a tab that shows nothing" }, { expectRunning: null }));
    expect(r).toMatchObject({ ok: false, code: "conflict" });
    expect((await entriesOf(u)).map((e) => [e.id, e.endedAt])).toEqual([[running.id, null]]);
  });

  it("a stop of a timer that's already stopped is not found and starts nothing", async () => {
    const { u, tabA, tabB } = await freelancer("stopped-twice");
    const e = unwrap(await as(tabA, () => te.startTimer({}, { expectRunning: null }))).entry;
    await backdate(e.id, 30);
    const stopped = unwrap(await as(tabA, () => te.stopTimer({ id: e.id }))).entry;

    expect(await as(tabB, () => te.stopTimer({ id: e.id }))).toMatchObject({ ok: false, code: "not_found" });
    const all = await entriesOf(u);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ endedAt: stopped.endedAt, durationSeconds: stopped.durationSeconds });
  });

  it("a double start (two requests at once) runs exactly one timer", async () => {
    const { u, tabA } = await freelancer("double-start");
    current.ctx = tabA;
    const results = await Promise.all([te.startTimer({}, { expectRunning: null }), te.startTimer({}, { expectRunning: null })]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toMatchObject([{ code: "conflict" }]);
    expect(await entriesOf(u)).toHaveLength(1);
  });

  it("a double stop (two requests at once) stops once and starts nothing", async () => {
    const { u, tabA } = await freelancer("double-stop");
    const e = unwrap(await as(tabA, () => te.startTimer({}, { expectRunning: null }))).entry;
    await backdate(e.id, 45);
    current.ctx = tabA;
    const results = await Promise.all([te.stopTimer({ id: e.id }), te.stopTimer({ id: e.id })]);
    const stopped = results.flatMap((r) => (r.ok ? [r.value.entry] : []));
    expect(stopped).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toMatchObject([{ code: "not_found" }]);
    const all = await entriesOf(u);
    expect(all.map((x) => [x.id, x.durationSeconds])).toEqual([[e.id, stopped[0]?.durationSeconds]]);
  });
});

describe("updateRunningTimer checks before it writes", () => {
  it("a stopped entry is not found and keeps its description, billable flag and times", async () => {
    const { tabA } = await freelancer("edit-stopped");
    const e = unwrap(await as(tabA, () => te.startTimer({ description: "before" }, { expectRunning: null }))).entry;
    await backdate(e.id, 120);
    const stopped = unwrap(await as(tabA, () => te.stopTimer({ id: e.id }))).entry;

    const r = await as(tabA, () => te.updateRunningTimer(e.id, { description: "after", billable: true }));
    expect(r).toMatchObject({ ok: false, code: "not_found" });
    const [row] = await db.select().from(timeEntries).where(eq(timeEntries.id, e.id));
    expect(row).toMatchObject({ description: "before", billable: false, startedAt: stopped.startedAt, endedAt: stopped.endedAt });
  });

  it("an admin can't change a teammate's running timer through it", async () => {
    const owner = await makeUser("owner");
    const ws = await createWorkspace(db, owner, "Team Co");
    const mate = await makeUser("mate");
    await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: mate, role: "member" });
    const mateTimer = unwrap(await as(await session(mate, ws), () => te.startTimer({ description: "mine" }, { expectRunning: null }))).entry;

    const ownerCtx = await session(owner, ws);
    expect(await as(ownerCtx, () => te.updateRunningTimer(mateTimer.id, { description: "hijacked" }))).toMatchObject({ ok: false, code: "not_found" });
    const [row] = await db.select().from(timeEntries).where(eq(timeEntries.id, mateTimer.id));
    expect(row).toMatchObject({ description: "mine", endedAt: null });
  });

  it("only description, billable and start are accepted: an end time or an owner is rejected and nothing is written", async () => {
    const { u, tabA } = await freelancer("whitelist");
    const e = unwrap(await as(tabA, () => te.startTimer({ description: "kept" }, { expectRunning: null }))).entry;
    const end = new Date(Date.now() + 3_600_000).toISOString();
    for (const patch of [{ endAt: end }, { description: "x", endAt: end }, { userId: "someone-else" }, {}] as never[]) {
      expect(await as(tabA, () => te.updateRunningTimer(e.id, patch))).toMatchObject({ ok: false, code: "invalid" });
    }
    expect((await runningOf(u)).map((x) => [x.id, x.description])).toEqual([[e.id, "kept"]]);
  });

  it("the start can move back up to 999 hours, never into the future, and never before 2000", async () => {
    const { tabA } = await freelancer("start-limits");
    const e = unwrap(await as(tabA, () => te.startTimer({}, { expectRunning: null }))).entry;
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();

    for (const startAt of [at(3_600_000), at(-1000 * 3600 * 1000), "1999-12-31T23:59:59Z"]) {
      expect(await as(tabA, () => te.updateRunningTimer(e.id, { startAt }))).toMatchObject({ ok: false, code: "invalid" });
    }
    const [unchanged] = await db.select().from(timeEntries).where(eq(timeEntries.id, e.id));
    expect(unchanged?.startedAt).toEqual(e.startedAt);

    const moved = unwrap(await as(tabA, () => te.updateRunningTimer(e.id, { startAt: at(-2 * 3_600_000), description: "moved" })));
    expect(moved.endedAt).toBeNull();
    expect(e.startedAt.getTime() - moved.startedAt.getTime()).toBeGreaterThanOrEqual(2 * 3_600_000 - 2000);
  });

  it("racing a stop, an edit either lands while running or is refused: never written after the stop", async () => {
    const { tabA } = await freelancer("edit-vs-stop");
    for (let i = 0; i < 5; i++) {
      const e = unwrap(await as(tabA, () => te.startTimer({ description: "orig" }, { expectRunning: null }))).entry;
      await backdate(e.id, 10);
      current.ctx = tabA;
      const [edit, stop] = await Promise.all([te.updateRunningTimer(e.id, { description: "edited" }), te.stopTimer({ id: e.id })]);
      expect(stop.ok).toBe(true);
      const [row] = await db.select().from(timeEntries).where(eq(timeEntries.id, e.id));
      expect(row?.endedAt).not.toBeNull();
      expect(row?.description).toBe(edit.ok ? "edited" : "orig");
    }
  });
});

// CLK-93: a reloaded page sends its stop again, and the first one may still arrive, before or after the Start that follows.
describe("a stop sent again after a reload", () => {
  it("ends the timer once when both copies arrive together, and the Start after them runs alone", async () => {
    const { u, tabA, tabB } = await freelancer("stop-twice");
    const first = unwrap(await as(tabA, () => te.startTimer({ description: "first" }, { expectRunning: null }))).entry;
    await backdate(first.id, 60);
    current.ctx = tabB;
    const answers = await Promise.all([te.stopTimer({ id: first.id }), te.stopTimer({ id: first.id })]);
    expect(answers.map((a) => (a.ok ? "stopped" : a.code)).sort()).toEqual(["not_found", "stopped"]);

    unwrap(await as(tabB, () => te.startTimer({ description: "second" }, { expectRunning: null })));
    expect((await runningOf(u)).map((e) => e.description)).toEqual(["second"]);
    expect(await entriesOf(u)).toHaveLength(2);
  });

  it("can't touch the new timer when the first copy arrives after a Start that switched from the old one", async () => {
    const { u, tabA } = await freelancer("stop-late");
    const first = unwrap(await as(tabA, () => te.startTimer({ description: "first" }, { expectRunning: null }))).entry;
    await backdate(first.id, 60);
    const second = unwrap(await as(tabA, () => te.startTimer({ description: "second" }, { expectRunning: first.id }))).entry;

    expect(await as(tabA, () => te.stopTimer({ id: first.id }))).toMatchObject({ ok: false, code: "conflict" });
    const [ended] = (await entriesOf(u)).filter((e) => e.id === first.id);
    expect(ended!.endedAt).toEqual(second.startedAt);
    expect((await runningOf(u)).map((e) => e.id)).toEqual([second.id]);
  });
});

describe("a Start that names a stop it hasn't heard back about", () => {
  const start = (ctx: Context, description: string, stopping: string) => as(ctx, () => te.startTimer({ description }, { expectRunning: null, stopping: { id: stopping, agoMs: 0 } }));

  it("runs whether or not that stop landed", async () => {
    for (const landed of [true, false]) {
      const { u, tabA } = await freelancer(`stopping-${landed}`);
      const first = unwrap(await as(tabA, () => te.startTimer({ description: "first" }, { expectRunning: null }))).entry;
      await backdate(first.id, 60);
      if (landed) unwrap(await as(tabA, () => te.stopTimer({ id: first.id })));

      unwrap(await start(tabA, "second", first.id));
      expect((await runningOf(u)).map((e) => e.description)).toEqual(["second"]);
      expect(await entriesOf(u)).toHaveLength(2);
    }
  });

  it("leaves a timer another tab started in the meantime", async () => {
    const { u, tabA, tabB } = await freelancer("stopping-other");
    const first = unwrap(await as(tabA, () => te.startTimer({ description: "first" }, { expectRunning: null }))).entry;
    await backdate(first.id, 60);
    const other = unwrap(await as(tabB, () => te.startTimer({ description: "other" }, { expectRunning: first.id }))).entry;

    expect(await start(tabA, "second", first.id)).toMatchObject({ ok: false, code: "conflict" });
    expect((await runningOf(u)).map((e) => e.id)).toEqual([other.id]);
  });
});

describe("a stop that names when it was pressed", () => {
  const MINUTE = 60_000;
  async function ranForTenMinutes(label: string) {
    const who = await freelancer(label);
    const first = unwrap(await as(who.tabA, () => te.startTimer({ description: "first" }, { expectRunning: null }))).entry;
    await backdate(first.id, 600);
    return { ...who, first };
  }
  const secondsOfFirst = async (userId: string) => (await entriesOf(userId)).find((e) => e.description === "first")!.durationSeconds;

  it("ends the entry at the press, not when the request arrives", async () => {
    const { u, tabA, first } = await ranForTenMinutes("pressed");
    unwrap(await as(tabA, () => te.stopTimer({ id: first.id, agoMs: 2 * MINUTE })));
    expect(await secondsOfFirst(u)).toBeGreaterThanOrEqual(478);
    expect(await secondsOfFirst(u)).toBeLessThanOrEqual(481);
  });

  it("ends it there too when the Start that replaces it arrives first", async () => {
    const { u, tabA, first } = await ranForTenMinutes("pressed-start");
    const second = unwrap(await as(tabA, () => te.startTimer({ description: "second" }, { expectRunning: null, stopping: { id: first.id, agoMs: 2 * MINUTE } }))).entry;
    expect(await secondsOfFirst(u)).toBeLessThanOrEqual(481);
    expect((await runningOf(u)).map((e) => e.id)).toEqual([second.id]);
    const [ended] = (await entriesOf(u)).filter((e) => e.id === first.id);
    expect(second.startedAt.getTime() - ended!.endedAt!.getTime()).toBeGreaterThanOrEqual(2 * MINUTE - 1000);
  });

  it.each([
    ["older than a stop may be sent", 6 * MINUTE],
    ["before the entry started", 11 * MINUTE],
  ])("refuses a press %s and leaves the timer running", async (_, agoMs) => {
    const { u, tabA, first } = await ranForTenMinutes(`refused-${agoMs}`);
    expect(await as(tabA, () => te.stopTimer({ id: first.id, agoMs }))).toMatchObject({ ok: false, code: "conflict" });
    expect((await runningOf(u)).map((e) => e.id)).toEqual([first.id]);
  });

  it("switches at the new start when the press a Start names is out of those limits", async () => {
    const { u, tabA, first } = await ranForTenMinutes("refused-start");
    const second = unwrap(await as(tabA, () => te.startTimer({ description: "second" }, { expectRunning: null, stopping: { id: first.id, agoMs: 6 * MINUTE } }))).entry;
    const [ended] = (await entriesOf(u)).filter((e) => e.id === first.id);
    expect(ended!.endedAt).toEqual(second.startedAt);
  });
});
