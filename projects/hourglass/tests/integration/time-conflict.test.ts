// CLK-422: a change of times says which times its sender was shown. The server compares them on the row it has locked and,
// when they differ, writes nothing and answers with the times the entry has now.
import { eq } from "drizzle-orm";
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

const te = await import("@/server/time-entries");
const actions = await import("@/app/(app)/tracker/entry-actions");
const timer = await import("@/app/(app)/tracker/actions");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { timeEntries } = schema;

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

/** A workspace of its own, acted in by its owner. */
async function signIn() {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name: "t", email: `conflict-${id.slice(0, 8)}@example.test` });
  const workspaceId = await createWorkspace(db, id, "W");
  const m = (await resolveMembership(db, id, workspaceId))!;
  current.ctx = { user: { id, name: "t", email: "t@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: "s" };
}

const at = (clock: string, day = 4) => new Date(`2026-12-0${day}T${clock}:00Z`);

async function entry() {
  await signIn();
  const r = await te.createEntry({ startAt: at("09:00"), endAt: at("10:00"), confirmed: true });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

const row = async (id: string) => (await db.select().from(timeEntries).where(eq(timeEntries.id, id)))[0]!;
/** The other client: it moves the entry, and the sender has not read that. */
const moveTo = (id: string, startedAt: Date, endedAt: Date | null) =>
  db.update(timeEntries).set({ startedAt, endedAt, durationSeconds: endedAt && (endedAt.getTime() - startedAt.getTime()) / 1000 }).where(eq(timeEntries.id, id));

const shown = { startAt: at("09:00"), endAt: at("10:00") };
const conflict = (startAt: Date, endAt: Date | null) => ({
  ok: false,
  code: "conflict",
  error: "This entry's times changed somewhere else, so nothing was saved. Check them and save again.",
  current: { startAt, endAt },
});

describe("updateEntry with the times the sender was shown", () => {
  it("saves over a description and a billable mark changed elsewhere", async () => {
    const e = await entry();
    await db.update(timeEntries).set({ description: "renamed elsewhere", billable: true }).where(eq(timeEntries.id, e.id));
    expect(await te.updateEntry(e.id, { endAt: at("11:00"), expected: shown })).toMatchObject({ ok: true });
    expect(await row(e.id)).toMatchObject({ endedAt: at("11:00"), description: "renamed elsewhere", billable: true });
  });

  it.each([
    ["an end", { endAt: at("11:00") }],
    ["a start", { startAt: at("08:00") }],
    ["both", { startAt: at("08:00"), endAt: at("11:00") }],
    ["a confirmed end", { endAt: at("11:00"), confirmed: true }],
  ])("writes nothing for %s when the date moved elsewhere, and answers the current times", async (_name, sent) => {
    const e = await entry();
    await moveTo(e.id, at("09:00", 1), at("10:00", 1));
    const moved = await row(e.id);
    expect(await te.updateEntry(e.id, { ...sent, description: "not saved either", expected: shown })).toEqual(conflict(at("09:00", 1), at("10:00", 1)));
    expect(await row(e.id)).toEqual(moved);
  });

  it("stores one of two saves sent together, and tells the other the times of the stored one", async () => {
    const e = await entry();
    const ends = [at("11:00"), at("12:00")];
    const results = await Promise.all(ends.map((endAt) => te.updateEntry(e.id, { endAt, expected: shown })));
    const stored = await row(e.id);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual(conflict(stored.startedAt, stored.endedAt));
  });

  it("answers a repeat of a stored save with success, and asks nothing about it", async () => {
    const e = await entry();
    const patch = { endAt: at("11:00"), expected: shown };
    expect(await te.updateEntry(e.id, patch)).toMatchObject({ ok: true });
    await te.createEntry({ startAt: at("10:30"), endAt: at("10:45"), confirmed: true });
    expect(await te.updateEntry(e.id, patch)).toMatchObject({ ok: true });
  });

  it("saves one side that makes a day or longer when the sender saw the other, and refuses it when not", async () => {
    const e = await entry();
    await moveTo(e.id, at("09:00", 1), at("10:00", 1));
    expect(await te.updateEntry(e.id, { endAt: at("11:00"), expected: shown })).toMatchObject({ ok: false, code: "conflict" });
    const now = { startAt: at("09:00", 1), endAt: at("10:00", 1) };
    expect(await te.updateEntry(e.id, { endAt: at("11:00"), expected: now })).toMatchObject({ ok: true, value: { durationSeconds: 74 * 3600 } });
  });
});

describe("updateRunningTimer with the start the sender was shown", () => {
  it("refuses another start than the stored one, and saves over the stored one", async () => {
    await signIn();
    const started = await te.startTimer({});
    if (!started.ok) throw new Error(started.error);
    const { id, startedAt } = started.value.entry;
    const elsewhere = new Date(startedAt.getTime() - 3_600_000);
    const typed = new Date(startedAt.getTime() - 7_200_000);
    await moveTo(id, elsewhere, null);

    expect(await te.updateRunningTimer(id, { startAt: typed, expected: { startAt: startedAt, endAt: null } })).toEqual(conflict(elsewhere, null));
    expect((await row(id)).startedAt).toEqual(elsewhere);
    expect(await te.updateRunningTimer(id, { startAt: typed, expected: { startAt: elsewhere, endAt: null } })).toMatchObject({ ok: true });
    expect((await row(id)).startedAt).toEqual(typed);
  });
});

describe("the actions require the shown times with a time", () => {
  const iso = { startAt: at("09:00").toISOString(), endAt: at("10:00").toISOString() };

  it("updateEntryAction", async () => {
    const e = await entry();
    const invalid = { ok: false, code: "invalid", error: "Reload the page and try again." };
    expect(await actions.updateEntryAction(e.id, { endAt: at("11:00").toISOString() })).toEqual(invalid);
    expect(await actions.updateEntryAction(e.id, { startAt: at("08:00").toISOString() })).toEqual(invalid);
    expect(await actions.updateEntryAction(e.id, { endAt: at("11:00").toISOString(), expected: "yesterday" as never })).toMatchObject({ ok: false, code: "invalid" });
    expect(await row(e.id)).toEqual(e);
    expect(await actions.updateEntryAction(e.id, { endAt: at("11:00").toISOString(), expected: iso })).toMatchObject({ ok: true });
  });

  it("updateTimerStartAction", async () => {
    await signIn();
    const started = await te.startTimer({});
    if (!started.ok) throw new Error(started.error);
    const { id, startedAt } = started.value.entry;
    const typed = new Date(startedAt.getTime() - 3_600_000).toISOString();
    expect(await timer.updateTimerStartAction(id, typed, true, undefined as never)).toMatchObject({ ok: false, code: "invalid" });
    expect((await row(id)).startedAt).toEqual(startedAt);
    expect(await timer.updateTimerStartAction(id, typed, true, startedAt)).toMatchObject({ ok: true });
  });
});
