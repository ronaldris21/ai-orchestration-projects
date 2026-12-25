// CLK-354: POST /tracker/stop. What it refuses, in which order, and that a refused Stop leaves the timer as it was.
import { eq, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { STOP_MAX_TRANSIT_MS } from "@/lib/stop-intent";
import type { Context } from "@/server/context";
import { createWorkspace, resolveMembership } from "@/server/workspaces";
import { stopRequest } from "./helpers/stop-request";

const caller = vi.hoisted(() => ({ ctx: null as Context | null, asked: 0 }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    caller.asked++;
    if (!caller.ctx) throw new Error("signed out");
    return caller.ctx;
  },
}));

const { POST } = await import("@/app/(app)/tracker/stop/route");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { timeEntries } = schema;

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3399");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await sql.end();
});

let me: { userId: string; workspaceId: string; id: string };

/** A signed-in caller whose timer has run ten minutes. */
async function running() {
  const userId = crypto.randomUUID();
  await db.insert(schema.user).values({ id: userId, name: "u", email: `stop-${userId}@example.test` });
  const workspaceId = await createWorkspace(db, userId, "W");
  const m = (await resolveMembership(db, userId, workspaceId))!;
  const ctx: Context = { user: { id: userId, name: "u", email: "u@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: "s" };
  const [entry] = await db.insert(timeEntries).values({ workspaceId, userId, description: "as it was", startedAt: new Date(Math.floor(Date.now() / 1000) * 1000 - 600_000) }).returning();
  return { userId, workspaceId, id: entry!.id, ctx };
}

beforeEach(async () => {
  const { ctx, ...mine } = await running();
  me = mine;
  caller.ctx = ctx;
  caller.asked = 0;
});

const entry = async (id = me.id) => (await db.select().from(timeEntries).where(eq(timeEntries.id, id)))[0]!;
const expectUntouched = async (id = me.id) => expect(await entry(id)).toMatchObject({ description: "as it was", endedAt: null, durationSeconds: null });
const body = (over: object = {}) => ({ id: me.id, agoMs: 0, sentAt: Date.now(), ...over });
const send = async (sent: unknown, origin?: string | null) => {
  const response = await POST(stopRequest(sent, origin));
  expect(response.headers.get("cache-control")).toBe("no-store");
  return { status: response.status, answer: (await response.json()) as Record<string, unknown> };
};
const LATE = { ok: false, code: "late", serverNow: expect.any(String) };

describe("POST /tracker/stop", () => {
  it("stops the timer at the press and says how long it ran", async () => {
    const { status, answer } = await send(body({ agoMs: 120_000 }));
    expect(status).toBe(200);
    expect(answer).toEqual({ ok: true, value: { durationSeconds: expect.any(Number), discarded: false } });
    const { durationSeconds, startedAt } = await entry();
    expect(durationSeconds).toBeGreaterThanOrEqual(478);
    expect(durationSeconds).toBeLessThanOrEqual(Math.ceil((Date.now() - startedAt.getTime()) / 1000) - 120 + 1);
  });

  it.each([
    ["another site", "http://evil.test"],
    ["another app on the same host", "http://localhost:3398"],
    ["the same host over another scheme", "https://localhost:3399"],
    ["an opaque origin", "null"],
    ["no origin at all", null],
  ])("refuses %s before it looks at the session or the body", async (_who, origin) => {
    const request = stopRequest(body(), origin);
    const response = await POST(request);
    expect(response.status).toBe(403);
    expect(caller.asked).toBe(0);
    expect(request.bodyUsed).toBe(false);
    await expectUntouched();
  });

  it("asks who is calling before it reads the body", async () => {
    caller.ctx = null;
    const request = stopRequest(body());
    await expect(POST(request)).rejects.toThrow("signed out");
    expect(request.bodyUsed).toBe(false);
    await expectUntouched();
  });

  it("answers 400 to a body that is not a Stop", async () => {
    const unsaid = { id: me.id, agoMs: 0 }; // when it was sent: null says "not known", but it has to be said
    for (const bad of [null, "x", {}, unsaid, body({ workspaceId: me.workspaceId }), body({ agoMs: -1 }), body({ sentAt: "now" }), body({ description: "x".repeat(10_001) })]) {
      expect(await send(bad)).toMatchObject({ status: 400, answer: { ok: false, code: "invalid" } });
    }
    const notJson = new Request("http://localhost/tracker/stop", { method: "POST", headers: { origin: "http://localhost:3399" }, body: "{" });
    expect((await POST(notJson)).status).toBe(400);
    await expectUntouched();
  });

  it.each([
    ["was sent six seconds ago", () => Date.now() - 6_000],
    ["does not say when it was sent", () => null],
    ["says it was sent two seconds from now", () => Date.now() + 2_000],
  ])("refuses a Stop that %s, and says what time it is", async (_what, sentAt) => {
    const { status, answer } = await send(body({ sentAt: sentAt(), description: "changed" }));
    expect(status).toBe(200);
    expect(answer).toMatchObject(LATE);
    expect(Math.abs(Date.parse(answer.serverNow as string) - Date.now())).toBeLessThan(5_000);
    await expectUntouched();
  });

  it("counts the time a Stop waits for the timer lock as time on its way", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const hasLock = new Promise<void>((r) => (locked = r));
    const holder = db.transaction(async (tx) => {
      await tx.execute(dsql`select pg_advisory_xact_lock(hashtext('hourglass.time_entries.running'), hashtext(${me.userId}))`);
      locked();
      await held;
    });
    await hasLock;
    const answered = send(body());
    const waiting = () => sql`select 1 from pg_locks where locktype = 'advisory' and not granted and objid::bigint = (hashtext(${me.userId})::bigint & 4294967295)`;
    await expect.poll(async () => (await waiting()).length, { timeout: 5_000 }).toBe(1);
    // In time so far; the rest of its way it spends in line.
    const later = Date.now() + STOP_MAX_TRANSIT_MS + 1_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(later);
    release();
    await holder;
    const { answer } = await answered.finally(() => clock.mockRestore());
    expect(answer).toMatchObject(LATE);
    await expectUntouched();
  });

  it("leaves another timer of the caller alone, however the Stop is dated", async () => {
    for (const sentAt of [Date.now(), Date.now() - 60_000]) expect((await send(body({ id: crypto.randomUUID(), sentAt }))).answer).toMatchObject({ ok: false, code: "conflict" });
    await expectUntouched();
  });

  it("answers not_found for a timer that has ended, also to a late Stop", async () => {
    await send(body());
    const stopped = await entry();
    for (const sentAt of [Date.now(), Date.now() - 60_000]) expect((await send(body({ sentAt }))).answer).toMatchObject({ ok: false, code: "not_found" });
    expect(await entry()).toEqual(stopped);
  });

  it("discards a timer that starts ahead of the clock: no press can come after its start", async () => {
    await db.update(timeEntries).set({ startedAt: new Date(Math.floor(Date.now() / 1000) * 1000 + 3_600_000) }).where(eq(timeEntries.id, me.id));
    expect((await send(body())).answer).toMatchObject({ ok: true, value: { discarded: true } });
    expect(await db.select().from(timeEntries).where(eq(timeEntries.id, me.id))).toEqual([]);
  });

  it("never reaches someone else's timer", async () => {
    const theirs = await running();
    expect((await send(body({ id: theirs.id }))).answer).toMatchObject({ ok: false, code: "conflict" });
    await expectUntouched(theirs.id);
    await expectUntouched();
  });

  it("saves the text that comes with it", async () => {
    expect((await send(body({ description: "  typed just before  " }))).answer).toMatchObject({ ok: true });
    expect(await entry()).toMatchObject({ description: "typed just before", endedAt: expect.any(Date) });
  });

  it("stops nothing when that text can't be saved", async () => {
    expect((await send(body({ description: "x".repeat(9_000) }))).answer).toMatchObject({ ok: false, code: "invalid", field: "description" });
    await expectUntouched();
  });
});
