import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import * as schema from "@/db/schema";
import type { Context } from "@/server/context";
import { addDays, startOfLocalDay } from "@/lib/time";
import { createWorkspace, resolveMembership } from "@/server/workspaces";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));

const { loadEntriesSince, loadEntryPage } = await import("@/app/(app)/tracker/entry-list-actions");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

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

async function makeCaller(timezone: string) {
  const userId = crypto.randomUUID();
  await db.insert(schema.user).values({ id: userId, name: "u", email: `list-${userId.slice(0, 8)}@example.test`, timezone });
  const workspaceId = await createWorkspace(db, userId, "W");
  const m = await resolveMembership(db, userId, workspaceId);
  if (!m) throw new Error("no membership");
  current.ctx = { user: { id: userId, name: "u", email: "u@example.test", timezone, prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: "s" };
  return { userId, workspaceId };
}

describe("loadEntryPage", () => {
  it("pages by two local weeks with no overlap and no gaps, across a DST change", async () => {
    const tz = "America/New_York";
    const { userId, workspaceId } = await makeCaller(tz);
    const starts: Date[] = [];
    for (let d = "2026-10-05"; d < "2026-12-14"; d = addDays(d, 1)) {
      const midnight = startOfLocalDay(d, tz);
      starts.push(midnight, new Date(midnight.getTime() - 1000), new Date(midnight.getTime() + 3600_000));
    }
    await db.insert(schema.timeEntries).values(
      starts.map((s) => ({ workspaceId, userId, startedAt: s, endedAt: new Date(s.getTime() + 60_000), durationSeconds: 60 })),
    );
    await db.insert(schema.timeEntries).values({ workspaceId, userId, startedAt: startOfLocalDay("2026-12-07", tz) });

    const seen: Date[] = [];
    let before = "2026-12-14";
    for (let i = 0; i < 6; i++) {
      const page = unwrap(await loadEntryPage(before));
      expect(page.hasOlder).toBe(i < 5);
      expect(page.from).toBe(addDays(before, -14));
      const lo = startOfLocalDay(page.from, tz).getTime();
      const hi = startOfLocalDay(before, tz).getTime();
      for (const e of page.entries) {
        expect(e.startedAt.getTime()).toBeGreaterThanOrEqual(lo);
        expect(e.startedAt.getTime()).toBeLessThan(hi);
      }
      const times = page.entries.map((e) => e.startedAt.getTime());
      expect(times).toEqual([...times].sort((a, b) => b - a));
      seen.push(...page.entries.map((e) => e.startedAt));
      before = page.from;
    }
    expect(seen.map((s) => s.getTime())).toEqual(starts.map((s) => s.getTime()).sort((a, b) => b - a));
  });

  it("returns only the caller's own entries in the current workspace", async () => {
    const other = await makeCaller("UTC");
    await db.insert(schema.timeEntries).values({
      workspaceId: other.workspaceId,
      userId: other.userId,
      startedAt: new Date("2026-12-01T10:00:00Z"),
      endedAt: new Date("2026-12-01T11:00:00Z"),
      durationSeconds: 3600,
    });
    const { workspaceId } = await makeCaller("UTC");
    expect(unwrap(await loadEntryPage("2026-12-07"))).toEqual({ entries: [], from: "2026-11-23", hasOlder: false, workspaceId, readAt: expect.any(Number) });
  });

  it("answers invalid, without throwing, for a forged week", async () => {
    await makeCaller("UTC");
    for (const before of ["2026-13-01", "2026-02-31", "garbage", "", "0001-01-01", "2026-12-07T00:00:00Z", 20261207, null, undefined]) {
      expect(await loadEntryPage(before)).toEqual({ ok: false, code: "invalid", error: "Invalid week." });
    }
    expect((await loadEntryPage("2028-02-29")).ok).toBe(true);
  });
});

describe("loadEntriesSince", () => {
  const DAY = 86_400_000;
  const finished = (workspaceId: string, userId: string, startedAt: Date) => ({ workspaceId, userId, startedAt, endedAt: new Date(startedAt.getTime() + 60_000), durationSeconds: 60 });

  it("returns every finished entry from the date to the end of this week, over more than a year, and whether older ones exist", async () => {
    const { userId, workspaceId } = await makeCaller("UTC");
    const now = Date.now();
    const starts = [new Date(now - DAY), new Date(now - 400 * DAY), new Date(now - 800 * DAY)];
    const nextWeekOrLater = new Date(now + 8 * DAY);
    await db.insert(schema.timeEntries).values([...starts, new Date(now - 900 * DAY), nextWeekOrLater].map((s) => finished(workspaceId, userId, s)));
    await db.insert(schema.timeEntries).values({ workspaceId, userId, startedAt: new Date(now - 3600_000) });

    const from = new Date(now - 850 * DAY).toISOString().slice(0, 10);
    const list = unwrap(await loadEntriesSince(from));
    expect(list.from).toBe(from);
    expect(list.hasOlder).toBe(true);
    expect(list.entries.map((e) => e.startedAt.getTime())).toEqual(starts.map((s) => s.getTime()));
  });

  it("returns only the caller's own entries in the current workspace", async () => {
    const other = await makeCaller("UTC");
    await db.insert(schema.timeEntries).values(finished(other.workspaceId, other.userId, new Date(Date.now() - DAY)));
    const { workspaceId } = await makeCaller("UTC");
    expect(unwrap(await loadEntriesSince("2000-01-01"))).toEqual({ entries: [], from: "2000-01-01", hasOlder: false, workspaceId, readAt: expect.any(Number) });
  });

  it("answers invalid, without throwing, for a forged date", async () => {
    await makeCaller("UTC");
    for (const from of ["2026-13-01", "garbage", "", "1999-11-30", "2101-01-01", 20261207, null, undefined]) {
      expect(await loadEntriesSince(from)).toEqual({ ok: false, code: "invalid", error: "Invalid week." });
    }
  });
});
