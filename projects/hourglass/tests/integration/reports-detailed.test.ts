// CLK-21: the detailed report's server side, and the entry actions its rows call. The page and the actions are public:
// filters come from a URL anyone can edit, and ids from a request anyone can craft.
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { NO_FILTERS, parseReportFilters, type ReportFilterState } from "@/lib/reports/filters";
import type { Context } from "@/server/context";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { getDetailedReport, getSummaryReport } = await import("@/server/reports");
const actions = await import("@/app/(app)/tracker/entry-actions");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { timeEntries, workspaceMembers } = schema;
const RANGE = { from: "2026-11-02", to: "2026-11-08" };
const HOUR = 3_600_000;

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

type Role = "owner" | "admin" | "member";
type Person = { id: string; name: string; role: Role };

async function addPerson(workspaceId: string, name: string, role: Role): Promise<Person> {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name, email: `det-${id.slice(0, 8)}@example.test`, timezone: "UTC" });
  await db.insert(workspaceMembers).values({ workspaceId, userId: id, role });
  return { id, name, role };
}

async function addWorkspace(name: string) {
  const [row] = await db.insert(schema.workspaces).values({ name }).returning({ id: schema.workspaces.id });
  return row!.id;
}

function actAs(person: Person, workspaceId: string) {
  current.ctx = { user: { id: person.id, name: person.name, email: "t@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: { id: workspaceId, name: "ws" }, role: person.role, sessionId: "s" };
}

type Seed = { id?: string; at: string; seconds?: number; billable?: boolean; description?: string; projectId?: string; createdAt?: Date };

async function addEntries(workspaceId: string, userId: string, seeds: Seed[]) {
  return db
    .insert(timeEntries)
    .values(
      seeds.map(({ at, seconds = 600, ...rest }) => ({
        workspaceId,
        userId,
        createdBy: userId,
        startedAt: new Date(at),
        endedAt: new Date(Date.parse(at) + seconds * 1000),
        durationSeconds: seconds,
        updatedAt: new Date("2026-01-01T00:00:00Z"),
        ...rest,
      })),
    )
    .returning();
}

async function report(page = 1, filters: ReportFilterState = NO_FILTERS, range = RANGE) {
  const r = await getDetailedReport({ ...range, filters, page });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

async function world() {
  const ws = await addWorkspace("Detail");
  const owner = await addPerson(ws, "Olive Owner", "owner");
  const admin = await addPerson(ws, "Adam Admin", "admin");
  const ann = await addPerson(ws, "Ann", "member");
  const bob = await addPerson(ws, "Bob", "member");
  const otherWs = await addWorkspace("Elsewhere");
  const outsider = await addPerson(otherWs, "Out Sider", "owner");
  return { ws, owner, admin, ann, bob, otherWs, outsider };
}

describe("detailed report pages", () => {
  let w: Awaited<ReturnType<typeof world>>;
  let ids: string[];
  beforeAll(async () => {
    w = await world();
    // Four entries share each start and every entry shares one creation time, so only the id separates many of them.
    const seeds = Array.from({ length: 120 }, (_, i) => ({
      at: new Date(Date.parse("2026-11-02T00:00:00Z") + Math.floor(i / 4) * HOUR).toISOString(),
      seconds: 60 + i,
      billable: i % 3 === 0,
      description: i % 2 ? "odd job" : "even job",
      createdAt: new Date("2026-11-09T00:00:00Z"),
    }));
    ids = (await addEntries(w.ws, w.ann.id, seeds)).map((e) => e.id);
    await addEntries(w.ws, w.bob.id, [{ at: "2026-11-03T09:00:00Z", seconds: 5000, billable: true }]);
    await addEntries(w.ws, w.ann.id, [{ at: "2026-11-09T00:00:00Z", description: "next week" }]);
    await db.insert(timeEntries).values({ workspaceId: w.ws, userId: w.owner.id, startedAt: new Date("2026-11-04T09:00:00Z"), description: "running" });
    await addEntries(w.otherWs, w.outsider.id, [{ at: "2026-11-03T09:00:00Z", description: "someone else's workspace" }]);
  });

  it("hold 50 rows each, newest start first, with nothing repeated or lost between them", async () => {
    actAs(w.owner, w.ws);
    const pages = [await report(1), await report(2), await report(3)];
    expect(pages.map((p) => p.entries.length)).toEqual([50, 50, 21]);
    expect(pages.map((p) => [p.page, p.pageCount, p.pageSize, p.count])).toEqual([[1, 3, 50, 121], [2, 3, 50, 121], [3, 3, 50, 121]]);
    const all = pages.flatMap((p) => p.entries);
    expect(new Set(all.map((e) => e.id)).size).toBe(121);
    const starts = all.map((e) => e.startedAt.getTime());
    expect(starts).toEqual([...starts].sort((a, b) => b - a));
    expect((await report(2)).entries.map((e) => e.id)).toEqual(pages[1]!.entries.map((e) => e.id));
  });

  it("break a tie on the start by the older entry first, then the higher id", async () => {
    actAs(w.owner, w.ws);
    const range = { from: "2026-10-05", to: "2026-10-11" };
    const at = "2026-10-06T09:00:00Z";
    const older = new Date("2026-10-06T10:00:00Z");
    const newer = new Date("2026-10-06T11:00:00Z");
    const ids = [1, 2, 3].map(() => crypto.randomUUID()).sort();
    // Inserted in neither the expected order nor its reverse, so an index scan alone cannot answer it.
    await addEntries(w.ws, w.owner.id, [
      { at, description: "older, low id", createdAt: older, id: ids[0] },
      { at, description: "newer", createdAt: newer, id: ids[2] },
      { at, description: "older, high id", createdAt: older, id: ids[1] },
      { at: "2026-10-06T08:00:00Z", description: "started earlier", createdAt: new Date("2026-10-06T08:00:00Z") },
    ]);
    const r = await report(1, NO_FILTERS, range);
    expect(r.entries.map((e) => e.description)).toEqual(["older, high id", "older, low id", "newer", "started earlier"]);
  });

  it("show the last page for a number past the end, and refuse one that is not a positive whole number", async () => {
    actAs(w.owner, w.ws);
    const past = await report(99);
    expect([past.page, past.entries.length]).toEqual([3, 21]);
    for (const page of [0, -1, 1.5, Number.NaN, 1e12]) expect((await getDetailedReport({ ...RANGE, page })).ok, String(page)).toBe(false);
  });

  it("total the whole filtered set on every page, with the summary's numbers", async () => {
    actAs(w.owner, w.ws);
    const cases: ReportFilterState[] = [NO_FILTERS, { ...NO_FILTERS, billable: true }, { ...NO_FILTERS, description: "odd" }, { ...NO_FILTERS, team: [w.ann.id] }];
    for (const filters of cases) {
      const summary = await getSummaryReport({ ...RANGE, group: "project", sub: null, filters });
      if (!summary.ok) throw new Error(summary.error);
      for (const page of [1, 2]) {
        const detailed = await report(page, filters);
        expect([detailed.totalSeconds, detailed.billableSeconds]).toEqual([summary.value.totalSeconds, summary.value.billableSeconds]);
      }
    }
    expect((await report(1)).totalSeconds).toBe(120 * 60 + (119 * 120) / 2 + 5000);
  });

  it("name each entry's owner for owners and admins", async () => {
    for (const who of [w.owner, w.admin]) {
      actAs(who, w.ws);
      const r = await report(1, { ...NO_FILTERS, team: [w.bob.id] });
      expect(r.entries.map((e) => e.userName)).toEqual(["Bob"]);
    }
  });

  it("show a member only their own entries, whatever the URL says", async () => {
    actAs(w.bob, w.ws);
    const tampered = parseReportFilters({ team: `${w.ann.id},${w.owner.id},${w.outsider.id}`, userId: w.ann.id, user: w.ann.id });
    for (const filters of [NO_FILTERS, tampered]) {
      const r = await report(3, filters);
      expect([r.page, r.count, r.totalSeconds]).toEqual([1, 1, 5000]);
      expect(r.entries.map((e) => e.userName)).toEqual([null]);
      expect(r.entries.every((e) => !ids.includes(e.id))).toBe(true);
    }
    const sneaked = await getDetailedReport({ ...RANGE, page: 1, userId: w.ann.id, workspaceId: w.otherWs } as Parameters<typeof getDetailedReport>[0]);
    expect(sneaked.ok && sneaked.value.count).toBe(1);
  });

  it("never reach another workspace", async () => {
    actAs(w.outsider, w.otherWs);
    const r = await report(1, parseReportFilters({ team: w.ann.id }));
    expect(r.entries.map((e) => e.description)).toEqual(["someone else's workspace"]);
  });
});

describe("edits from the detailed report", () => {
  // With the times the row showed (CLK-422): the hour `annsEntry` adds.
  const span = { startAt: "2026-11-05T09:00:00Z", endAt: "2026-11-05T11:00:00Z", expected: { startAt: "2026-11-05T09:00:00Z", endAt: "2026-11-05T10:00:00Z" } };

  async function annsEntry() {
    const w = await world();
    const [entry] = await addEntries(w.ws, w.ann.id, [{ at: span.startAt, seconds: 3600, description: "ann's work" }]);
    const row = async () => (await db.select().from(timeEntries).where(eq(timeEntries.id, entry!.id)))[0];
    return { ...w, entry: entry!, row };
  }

  it.each(["owner", "admin"] as const)("let an %s change a member's entry, which stays the member's", async (role) => {
    const w = await annsEntry();
    actAs(w[role], w.ws);
    expect(await actions.updateEntryAction(w.entry.id, span)).toMatchObject({ ok: true });
    const after = await w.row();
    expect(after).toMatchObject({ userId: w.ann.id, createdBy: w.ann.id, durationSeconds: 7200 });
    expect(after!.updatedAt.getTime()).toBeGreaterThan(w.entry.updatedAt.getTime());
    expect((await report()).totalSeconds).toBe(7200);
  });

  it.each(["bob", "outsider"] as const)("refuse %s editing or deleting it with a crafted call", async (who) => {
    const w = await annsEntry();
    actAs(w[who], who === "outsider" ? w.otherWs : w.ws);
    const refused = { ok: false, code: "not_found" };
    expect(await actions.updateEntryAction(w.entry.id, { ...span, userId: w[who].id } as never)).toMatchObject(refused);
    expect(await actions.updateEntryAction(w.entry.id, { description: "mine now", billable: true })).toMatchObject(refused);
    expect(await actions.deleteEntryAction(w.entry.id)).toMatchObject(refused);
    expect(await w.row()).toEqual(w.entry);
  });
});
