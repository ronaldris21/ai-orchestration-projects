// CLK-8: the entry list's week-window pages against a throwaway database. Only getContext() is replaced.
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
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

const { loadEntryPage } = await import("@/app/(app)/tracker/entry-list-actions");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

async function makeCaller(timezone: string) {
  const userId = crypto.randomUUID();
  await db.insert(schema.user).values({ id: userId, name: "u", email: `list-${userId.slice(0, 8)}@example.test`, timezone });
  const workspaceId = await createWorkspace(db, userId, "W");
  const m = await resolveMembership(db, userId, workspaceId);
  if (!m) throw new Error("no membership");
  current.ctx = { user: { id: userId, name: "u", email: "u@example.test", timezone }, workspace: m.workspace, role: m.role, sessionId: "s" };
  return { userId, workspaceId };
}

describe("loadEntryPage", () => {
  it("pages by two local weeks with no overlap and no gaps, across a DST change", async () => {
    const tz = "America/New_York"; // DST ends Sun, Nov 1 2026
    const { userId, workspaceId } = await makeCaller(tz);
    // Entries on and next to every local midnight from Oct 5 to Dec 13, 2026.
    const starts: Date[] = [];
    for (let d = "2026-10-05"; d < "2026-12-14"; d = addDays(d, 1)) {
      const midnight = startOfLocalDay(d, tz);
      starts.push(midnight, new Date(midnight.getTime() - 1000), new Date(midnight.getTime() + 3600_000));
    }
    await db.insert(schema.timeEntries).values(
      starts.map((s) => ({ workspaceId, userId, startedAt: s, endedAt: new Date(s.getTime() + 60_000), durationSeconds: 60 })),
    );
    // A running timer is never listed.
    await db.insert(schema.timeEntries).values({ workspaceId, userId, startedAt: startOfLocalDay("2026-12-07", tz) });

    const seen: string[] = [];
    let before = "2026-12-14"; // a Monday
    for (let i = 0; i < 5; i++) {
      const page = await loadEntryPage(before);
      expect(page.from).toBe(addDays(before, -14));
      const lo = startOfLocalDay(page.from, tz).getTime();
      const hi = startOfLocalDay(before, tz).getTime();
      for (const e of page.entries) {
        expect(e.startedAt.getTime()).toBeGreaterThanOrEqual(lo);
        expect(e.startedAt.getTime()).toBeLessThan(hi);
      }
      const times = page.entries.map((e) => e.startedAt.getTime());
      expect(times).toEqual([...times].sort((a, b) => b - a));
      seen.push(...page.entries.map((e) => e.id));
      before = page.from;
    }
    // Oct 5 + 70 days = Dec 14: five pages cover the seeded days exactly; the 1-second-before-Oct-5 entry is older.
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toHaveLength(starts.length - 1);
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
    await makeCaller("UTC");
    expect((await loadEntryPage("2026-12-07")).entries).toEqual([]);
  });

  it("rejects a malformed week", async () => {
    await makeCaller("UTC");
    await expect(loadEntryPage("2026-13-45")).rejects.toThrow("Invalid week.");
    await expect(loadEntryPage("next week")).rejects.toThrow("Invalid week.");
  });
});
