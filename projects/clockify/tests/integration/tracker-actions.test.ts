// CLK-7: the timer bar's server actions refuse callers without a session. Nothing is mocked except the request
// itself: next/headers returns the headers of a request with no (or a forged) session cookie, and the real
// getContext() and better-auth decide.
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { createWorkspace } from "@/server/workspaces";

const request = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(request.cookie ? { cookie: request.cookie } : {}),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {}, has: () => false }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const sql = postgres(inject("databaseUrl"), { max: 2, onnotice: () => {} });
const db = drizzle(sql, { schema });

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-at-least-32-chars";
  process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
});
afterAll(async () => {
  await sql.end();
});

/** Next's redirect() throws an error whose digest names the target. */
async function redirectTarget(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  const digest = (err as { digest?: unknown } | null)?.digest;
  if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw new Error(`expected a redirect, got ${String(err)}`);
  return digest.split(";")[2] ?? "";
}

type Actions = typeof import("@/app/(app)/tracker/actions");

/** A real user with a running timer: no unauthenticated call may stop, change or add to it. */
let victim: { entryId: string };
beforeAll(async () => {
  const userId = crypto.randomUUID();
  await db.insert(schema.user).values({ id: userId, name: "victim", email: `victim-${userId.slice(0, 8)}@example.test` });
  const ws = await createWorkspace(db, userId, "Victim Co");
  const [entry] = await db
    .insert(schema.timeEntries)
    .values({ workspaceId: ws, userId, description: "original", startedAt: new Date(Date.now() - 60_000) })
    .returning();
  victim = { entryId: entry!.id };
});

async function expectNothingWritten() {
  const [entry] = await sql<{ description: string; billable: boolean; ended_at: Date | null }[]>`
    select description, billable, ended_at from time_entries where id = ${victim.entryId}`;
  expect(entry).toEqual({ description: "original", billable: false, ended_at: null });
  const [sneaky] = await sql<{ n: number }[]>`select count(*)::int as n from time_entries where description = 'sneaky'`;
  expect(sneaky?.n).toBe(0);
}

const CASES: [string, (a: Actions) => Promise<unknown>][] = [
  ["getTimerAction", (a) => a.getTimerAction()],
  ["startTimerAction", (a) => a.startTimerAction({ description: "sneaky", billable: true })],
  ["stopTimerAction", (a) => a.stopTimerAction()],
  ["updateTimerAction", (a) => a.updateTimerAction(victim.entryId, { description: "sneaky", billable: true, startAt: new Date(0).toISOString() })],
];

describe("tracker actions without a valid session", () => {
  for (const [label, cookie] of [
    ["no cookie", ""],
    ["a forged session cookie", "hourglass.session_token=forged.token"],
  ] as const) {
    for (const [name, run] of CASES) {
      it(`${name} redirects to /login and writes nothing, with ${label}`, async () => {
        request.cookie = cookie;
        const actions = await import("@/app/(app)/tracker/actions");
        expect(await redirectTarget(run(actions))).toBe("/login");
        await expectNothingWritten();
      });
    }
  }
});
