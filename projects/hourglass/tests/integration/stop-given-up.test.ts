import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { STOP_GIVEN_UP_COOKIE } from "@/lib/stop-intent";
import type { Context } from "@/server/context";
import { createWorkspace, resolveMembership } from "@/server/workspaces";

const request = vi.hoisted(() => ({ ctx: null as Context | null, cookies: {} as Record<string, string> }));
vi.mock("@/server/context", () => ({ getContext: async () => request.ctx! }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name in request.cookies ? { name, value: request.cookies[name] } : undefined) }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { stopTimerAction } = await import("@/app/(app)/tracker/actions");

const sql = postgres(inject("databaseUrl"), { max: 2, onnotice: () => {} });
const db = drizzle(sql, { schema });

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

/** A signed-in caller with a timer that has run a minute. */
async function running() {
  const userId = crypto.randomUUID();
  await db.insert(schema.user).values({ id: userId, name: "u", email: `give-up-${userId.slice(0, 8)}@example.test` });
  const workspaceId = await createWorkspace(db, userId, "W");
  const m = (await resolveMembership(db, userId, workspaceId))!;
  request.ctx = { user: { id: userId, name: "u", email: "u@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: "s" };
  const [entry] = await db.insert(schema.timeEntries).values({ workspaceId, userId, startedAt: new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000) }).returning();
  return entry!.id;
}

const endedAt = async (id: string) => (await db.select().from(schema.timeEntries).where(eq(schema.timeEntries.id, id)))[0]!.endedAt;

describe("a Stop the browser gave up on", () => {
  it("is refused and the timer keeps running", async () => {
    const id = await running();
    request.cookies = { [STOP_GIVEN_UP_COOKIE]: id };
    for (const agoMs of [undefined, 1_000]) {
      expect(await stopTimerAction(id, agoMs)).toEqual({ ok: false, code: "conflict", error: "That Stop can't be applied anymore. The timer is still running." });
    }
    expect(await endedAt(id)).toBeNull();
  });

  it("does not hold back the Stop of another timer", async () => {
    const id = await running();
    request.cookies = { [STOP_GIVEN_UP_COOKIE]: crypto.randomUUID() };
    expect((await stopTimerAction(id)).ok).toBe(true);
    expect(await endedAt(id)).not.toBeNull();
  });
});
