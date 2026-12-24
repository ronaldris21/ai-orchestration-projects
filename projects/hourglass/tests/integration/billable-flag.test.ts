// CLK-159, the billable rule on the server: picking a project on an entry that has none can turn `$` on, when the project
// is billable by default. No project change turns it off, and a `billable` the client sends always wins.
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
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
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;
const te = await import("@/server/time-entries");
const { continueEntry, duplicateEntry } = await import("@/server/entry-copy");
const { updateEntryAction } = await import("@/app/(app)/tracker/entry-actions");
const { entryAmountMinor } = await import("@/server/entry-amounts");
const { getDb } = await import("@/db/client");

const sql = postgres(url, { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { timeEntries } = schema;
afterAll(() => sql.end());

let workspaceId: string;
let userId: string;
/** Two projects per default, so a change can stay on the same default too. */
let billed: string;
let unbilled: string;

async function newProject(billableByDefault: boolean) {
  const [row] = await sql<{ id: string }[]>`
    insert into projects (workspace_id, name, color, billable_by_default)
    values (${workspaceId}, ${crypto.randomUUID()}, '#0ea5e9', ${billableByDefault}) returning id`;
  return row!.id;
}

async function makeUser() {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name: "Flag", email: `flag-${id.slice(0, 8)}@example.test` });
  return id;
}

async function actAs(id: string) {
  const m = await resolveMembership(db, id, workspaceId);
  current.ctx = { user: { id, name: "t", email: "t@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m!.workspace, role: m!.role, sessionId: "s" };
}

beforeAll(async () => {
  userId = await makeUser();
});
beforeEach(async () => {
  await sql`delete from time_entries where user_id = ${userId}`;
  workspaceId = await createWorkspace(db, userId, "Flag Co");
  await actAs(userId);
  billed = await newProject(true);
  unbilled = await newProject(false);
});

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

const hour = { startAt: "2026-07-01T09:00:00Z", endAt: "2026-07-01T10:00:00Z", confirmed: true as const };

/** How each surface changes the project of an entry that already exists. */
const KINDS = [
  {
    kind: "a finished entry",
    make: (projectId: string | null, billable?: boolean) => te.createEntry({ ...hour, projectId, billable }),
    change: (id: string, patch: { projectId: string | null; billable?: boolean }) => te.updateEntry(id, patch),
  },
  {
    kind: "a running timer",
    make: async (projectId: string | null, billable?: boolean) => {
      const r = await te.startTimer({ projectId, billable });
      return r.ok ? { ok: true as const, value: r.value.entry } : r;
    },
    change: (id: string, patch: { projectId: string | null; billable?: boolean }) => te.updateRunningTimer(id, patch),
  },
];

describe.each(KINDS)("billable rule on $kind", ({ make, change }) => {
  const made = async (projectId: string | null, billable?: boolean) => unwrap(await make(projectId, billable)).id;
  const moved = async (id: string, projectId: string | null, billable?: boolean) => unwrap(await change(id, { projectId, billable })).billable;

  it("a billable entry moved to a non-billable project stays billable", async () => {
    expect(await moved(await made(billed), unbilled)).toBe(true);
  });

  it("a non-billable entry that has a project is not turned on by another one", async () => {
    expect(await moved(await made(unbilled), billed)).toBe(false);
  });

  it("clearing a billable entry's project keeps $, and so does picking a non-billable one after", async () => {
    const id = await made(billed);
    expect(await moved(id, null)).toBe(true);
    expect(await moved(id, unbilled)).toBe(true);
  });

  it("a project billable by default turns $ on for an entry that has none", async () => {
    expect(await moved(await made(null), billed)).toBe(true);
    const cleared = await made(unbilled);
    await moved(cleared, null);
    expect(await moved(cleared, billed)).toBe(true);
  });

  it("a project with no billable default never turns $ off on an entry that has none", async () => {
    expect(await moved(await made(null, true), unbilled)).toBe(true);
  });

  it("a billable sent by the client wins, with and without a project before", async () => {
    expect(await moved(await made(null, true), unbilled, false)).toBe(false);
    expect(await moved(await made(null), billed, false)).toBe(false);
    expect(await moved(await made(billed), unbilled, false)).toBe(false);
    expect(await moved(await made(unbilled), billed, true)).toBe(true);
  });
});

describe("billable rule when an admin edits a member's entry (detailed report)", () => {
  it("assigning a project with no billable default keeps the member's $ on", async () => {
    const member = await makeUser();
    await db.insert(schema.workspaceMembers).values({ workspaceId, userId: member, role: "member" });
    await actAs(member);
    const { id } = unwrap(await te.createEntry({ ...hour, billable: true }));
    await actAs(userId);
    expect(await updateEntryAction(id, { projectId: unbilled })).toEqual({ ok: true, value: { billable: true } });
  });
});

describe("billable rule on copies", () => {
  it("duplicate and continue keep the source's flag against the project's default", async () => {
    const source = unwrap(await te.createEntry({ ...hour, projectId: unbilled, billable: true }));
    const copy = await duplicateEntry(source.id, { confirmed: true });
    expect(copy.ok && copy.value.billable).toBe(true);
    expect(unwrap(await continueEntry(source.id)).entry.billable).toBe(true);
  });
});

describe("billable rule and the amount", () => {
  const amountOf = async (id: string) =>
    (await getDb().select({ amount: entryAmountMinor("USD") }).from(timeEntries).where(eq(timeEntries.id, id)))[0]!.amount;

  it.each([
    ["billable", () => billed, () => unbilled, "8000"],
    ["non-billable", () => unbilled, () => billed, "0"],
  ])("a %s entry's amount stays the same when it moves to a project with the same rate and the other default", async (_flag, from, to, amount) => {
    for (const projectId of [billed, unbilled]) {
      await sql`insert into billable_rates (workspace_id, project_id, currency, rate_minor, effective_from)
        values (${workspaceId}, ${projectId}, 'USD', 8000, '2026-01-01T00:00:00Z')`;
    }
    const { id } = unwrap(await te.createEntry({ ...hour, projectId: from() }));
    expect(await amountOf(id)).toBe(amount);
    unwrap(await te.updateEntry(id, { projectId: to() }));
    expect(await amountOf(id)).toBe(amount);
  });
});
