// CLK-20: the report filter bar's server side. One buildEntryFilter serves the summary table and chart.
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { NO_FILTERS, NONE, type ReportFilterState } from "@/lib/reports/filters";
import type { Context } from "@/server/context";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));

const { getReportFilterOptions, getSummaryChart, getSummaryReport } = await import("@/server/reports");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const RANGE = { from: "2026-11-02", to: "2026-11-08" };

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

async function addUser(name: string) {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name, email: `flt-${id.slice(0, 8)}@example.test`, timezone: "UTC" });
  return { id, name };
}

async function workspace(name: string) {
  const [row] = await db.insert(schema.workspaces).values({ name }).returning({ id: schema.workspaces.id });
  return row!.id;
}

async function catalog(ws: string, prefix: string) {
  const [acme, globex] = await db.insert(schema.clients).values([{ workspaceId: ws, name: `${prefix}Acme` }, { workspaceId: ws, name: `${prefix}Globex` }]).returning({ id: schema.clients.id });
  const [web, app, internal] = await db
    .insert(schema.projects)
    .values([
      { workspaceId: ws, clientId: acme!.id, name: `${prefix}Website`, color: "#2563eb" },
      { workspaceId: ws, clientId: globex!.id, name: `${prefix}App`, color: "#db2777", archivedAt: new Date() },
      { workspaceId: ws, clientId: null, name: `${prefix}Internal`, color: "#ea580c" },
    ])
    .returning({ id: schema.projects.id });
  const [design, meeting] = await db.insert(schema.tags).values([{ workspaceId: ws, name: `${prefix}design` }, { workspaceId: ws, name: `${prefix}meeting` }]).returning({ id: schema.tags.id });
  return { acme: acme!.id, globex: globex!.id, web: web!.id, app: app!.id, internal: internal!.id, design: design!.id, meeting: meeting!.id };
}

type Seed = { ws: string; user: string; day: number; seconds: number; project?: string; billable?: boolean; description?: string; tags?: string[] };
async function seed(r: Seed) {
  const startedAt = new Date(Date.UTC(2026, 10, r.day, 12));
  const [entry] = await db
    .insert(schema.timeEntries)
    .values({
      workspaceId: r.ws,
      userId: r.user,
      projectId: r.project ?? null,
      billable: r.billable ?? false,
      description: r.description ?? "",
      startedAt,
      endedAt: new Date(startedAt.getTime() + r.seconds * 1000),
      durationSeconds: r.seconds,
    })
    .returning({ id: schema.timeEntries.id });
  if (r.tags) await db.insert(schema.timeEntryTags).values(r.tags.map((tagId) => ({ workspaceId: r.ws, timeEntryId: entry!.id, tagId })));
}

let wsA: string;
let wsB: string;
let owner: { id: string; name: string };
let ann: typeof owner;
let bob: typeof owner;
let former: typeof owner;
let outsider: typeof owner;
let a: Awaited<ReturnType<typeof catalog>>;
let b: typeof a;

beforeAll(async () => {
  [owner, ann, bob, former, outsider] = (await Promise.all(["Olive Owner", "Ann", "Bob", "Former Fred", "Out Sider"].map(addUser))) as [typeof owner, typeof owner, typeof owner, typeof owner, typeof owner];
  wsA = await workspace("A");
  wsB = await workspace("B");
  await db.insert(schema.workspaceMembers).values([
    { workspaceId: wsA, userId: owner.id, role: "owner" },
    { workspaceId: wsA, userId: ann.id, role: "member" },
    { workspaceId: wsA, userId: bob.id, role: "member" },
    { workspaceId: wsB, userId: outsider.id, role: "owner" },
  ]);
  a = await catalog(wsA, "");
  b = await catalog(wsB, "B ");
  // Each duration is a different power of two, so a total names exactly the entries that matched.
  await seed({ ws: wsA, user: ann.id, day: 2, seconds: 1, project: a.web, billable: true, description: "Homepage BUILD", tags: [a.design, a.meeting] });
  await seed({ ws: wsA, user: ann.id, day: 3, seconds: 2, project: a.app, description: "50% done", tags: [a.design] });
  await seed({ ws: wsA, user: bob.id, day: 4, seconds: 4, project: a.web, description: "500 done" });
  await seed({ ws: wsA, user: bob.id, day: 5, seconds: 8, project: a.internal, billable: true, description: "a_b \\ c", tags: [a.meeting] });
  await seed({ ws: wsA, user: ann.id, day: 6, seconds: 16, description: "axb" });
  await seed({ ws: wsA, user: former.id, day: 6, seconds: 32, project: a.app });
  await seed({ ws: wsB, user: outsider.id, day: 4, seconds: 64, project: b.web, description: "Homepage build", tags: [b.design] });
  as(owner, "owner");
});

function as(person: { id: string; name: string }, role: Context["role"], ws = wsA) {
  current.ctx = { user: { id: person.id, name: person.name, email: "x@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: { id: ws, name: "W" }, role, sessionId: "s" };
}

/** The report's total, after checking that the chart was filtered the same way. */
async function total(filters: Partial<ReportFilterState>): Promise<number> {
  const all = { ...NO_FILTERS, ...filters };
  const report = await getSummaryReport({ ...RANGE, group: "project", sub: null, filters: all });
  const chart = await getSummaryChart({ ...RANGE, filters: all });
  if (!report.ok || !chart.ok) throw new Error("expected a report and a chart");
  expect(chart.value.buckets.reduce((n, x) => n + x.seconds, 0)).toBe(report.value.totalSeconds);
  return report.value.totalSeconds;
}

const EVERYTHING = 1 + 2 + 4 + 8 + 16 + 32;

describe("each filter alone", () => {
  beforeAll(() => as(owner, "owner"));

  it("no filter holds the whole workspace", async () => {
    expect(await total({})).toBe(EVERYTHING);
  });

  it("team, including a former member who still has time here", async () => {
    expect(await total({ team: [ann.id] })).toBe(1 + 2 + 16);
    expect(await total({ team: [ann.id, bob.id] })).toBe(1 + 2 + 4 + 8 + 16);
    expect(await total({ team: [former.id] })).toBe(32);
  });

  it("client, where (none) holds time with no project and projects with no client", async () => {
    expect(await total({ client: [a.acme] })).toBe(1 + 4);
    expect(await total({ client: [NONE] })).toBe(8 + 16);
    expect(await total({ client: [a.globex, NONE] })).toBe(2 + 32 + 8 + 16);
  });

  it("project, with (none)", async () => {
    expect(await total({ project: [a.web] })).toBe(1 + 4);
    expect(await total({ project: [NONE] })).toBe(16);
    expect(await total({ project: [a.internal, NONE] })).toBe(8 + 16);
  });

  it("tag, with (none); an entry with two chosen tags counts once", async () => {
    expect(await total({ tag: [a.design] })).toBe(1 + 2);
    expect(await total({ tag: [a.design, a.meeting] })).toBe(1 + 2 + 8);
    expect(await total({ tag: [NONE] })).toBe(4 + 16 + 32);
    expect(await total({ tag: [a.meeting, NONE] })).toBe(1 + 8 + 4 + 16 + 32);
  });

  it("billable and non-billable", async () => {
    expect(await total({ billable: true })).toBe(1 + 8);
    expect(await total({ billable: false })).toBe(2 + 4 + 16 + 32);
  });

  it("description contains, ignoring case", async () => {
    expect(await total({ description: "homepage build" })).toBe(1);
    expect(await total({ description: "DONE" })).toBe(2 + 4);
  });

  it("description takes %, _ and \\ literally", async () => {
    expect(await total({ description: "50%" })).toBe(2);
    expect(await total({ description: "a_b" })).toBe(8);
    expect(await total({ description: "\\" })).toBe(8);
    expect(await total({ description: "%" })).toBe(2);
    expect(await total({ description: "'; drop table tags; --" })).toBe(0);
  });
});

describe("combinations and scoping", () => {
  it("project and tag together narrow to entries that match both", async () => {
    as(owner, "owner");
    expect(await total({ project: [a.web], tag: [a.design] })).toBe(1);
    expect(await total({ project: [a.internal], tag: [a.design] })).toBe(0);
    expect(await total({ project: [a.web], tag: [NONE] })).toBe(4);
  });

  it("keeps the tag sub-groups and group totals consistent under a tag filter", async () => {
    as(owner, "owner");
    const r = await getSummaryReport({ ...RANGE, group: "project", sub: "tag", filters: { ...NO_FILTERS, tag: [a.design] } });
    if (!r.ok) throw new Error(r.error);
    expect(r.value.groups.map((g) => [g.label, g.seconds])).toEqual([
      ["App", 2],
      ["Website", 1],
    ]);
  });

  it("drops another workspace's ids, so they neither leak nor narrow the report", async () => {
    as(owner, "owner");
    expect(await total({ project: [b.web] })).toBe(EVERYTHING);
    expect(await total({ client: [b.acme] })).toBe(EVERYTHING);
    expect(await total({ tag: [b.design] })).toBe(EVERYTHING);
    expect(await total({ team: [outsider.id] })).toBe(EVERYTHING);
    expect(await total({ project: [b.web, a.web] })).toBe(1 + 4);
    expect(await total({ project: ["not-a-uuid"] })).toBe(EVERYTHING);
  });

  it("keeps a member to their own entries, whatever user ids they pass", async () => {
    as(ann, "member");
    expect(await total({ team: [bob.id] })).toBe(1 + 2 + 16);
    expect(await total({ team: [bob.id, ann.id] })).toBe(1 + 2 + 16);
    expect(await total({ project: [a.web] })).toBe(1);
    expect(await total({ description: "done" })).toBe(2);
  });

  it("refuses an oversized filter", async () => {
    as(owner, "owner");
    const tag = Array.from({ length: 201 }, () => a.design);
    expect((await getSummaryReport({ ...RANGE, group: "project", sub: null, filters: { ...NO_FILTERS, tag } })).ok).toBe(false);
    expect((await getSummaryChart({ ...RANGE, filters: { ...NO_FILTERS, description: "x".repeat(3001) } })).ok).toBe(false);
  });
});

describe("filter options", () => {
  it("offers an owner this workspace's people, clients, projects and tags, archived ones marked", async () => {
    as(owner, "owner");
    const options = await getReportFilterOptions();
    expect(options.team!.map((o) => o.name)).toEqual(["Ann", "Bob", "Former Fred", "Olive Owner"]);
    expect(options.client.map((o) => o.name)).toEqual(["Acme", "Globex"]);
    expect(options.project.map((o) => [o.name, o.detail, o.archived])).toEqual([
      ["App", "Globex", true],
      ["Internal", null, false],
      ["Website", "Acme", false],
    ]);
    expect(options.tag.map((o) => o.name)).toEqual(["design", "meeting"]);
  });

  it("offers a member no team list", async () => {
    as(ann, "member");
    const options = await getReportFilterOptions();
    expect(options.team).toBeNull();
    expect(JSON.stringify(options)).not.toContain(bob.id);
  });

  it("offers another workspace nothing of this one", async () => {
    as(outsider, "owner", wsB);
    const options = await getReportFilterOptions();
    expect(options.team!.map((o) => o.name)).toEqual(["Out Sider"]);
    expect(options.project.every((o) => o.name.startsWith("B "))).toBe(true);
  });
});
