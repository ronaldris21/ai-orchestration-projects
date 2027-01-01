import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import * as schema from "@/db/schema";
import { startOfLocalDay } from "@/lib/time";
import type { Context } from "@/server/context";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));

const { getSummaryChart, getSummaryReport } = await import("@/server/reports");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const TZ = "America/New_York";
const RUN = crypto.randomUUID().slice(0, 8);

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

type Person = { id: string; name: string };
type World = {
  wsA: string;
  wsB: string;
  owner: Person;
  admin: Person;
  ann: Person;
  bob: Person;
  outsider: Person;
  projects: { web: string; brand: string; internal: string };
};

async function addUser(name: string): Promise<Person> {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name, email: `rpt-${id.slice(0, 8)}@example.test`, timezone: TZ });
  return { id, name };
}

async function makeWorld(): Promise<World> {
  const [owner, admin, ann, bob, outsider] = await Promise.all(["Olive Owner", "Adam Admin", "Ann", "Bob", "Out Sider"].map(addUser));
  const [a, b] = await db.insert(schema.workspaces).values([{ name: `A-${RUN}` }, { name: `B-${RUN}` }]).returning({ id: schema.workspaces.id });
  const wsA = a!.id;
  const wsB = b!.id;
  await db.insert(schema.workspaceMembers).values([
    { workspaceId: wsA, userId: owner!.id, role: "owner" },
    { workspaceId: wsA, userId: admin!.id, role: "admin" },
    { workspaceId: wsA, userId: ann!.id, role: "member" },
    { workspaceId: wsA, userId: bob!.id, role: "member" },
    { workspaceId: wsB, userId: outsider!.id, role: "owner" },
  ]);
  const [acme] = await db.insert(schema.clients).values({ workspaceId: wsA, name: "Acme" }).returning({ id: schema.clients.id });
  const [web, brand, internal] = await db
    .insert(schema.projects)
    .values([
      { workspaceId: wsA, clientId: acme!.id, name: "Website", color: "#2563eb" },
      { workspaceId: wsA, clientId: acme!.id, name: "Brand", color: "#db2777" },
      { workspaceId: wsA, clientId: null, name: "Internal", color: "#ea580c" },
    ])
    .returning({ id: schema.projects.id });
  return { wsA, wsB, owner: owner!, admin: admin!, ann: ann!, bob: bob!, outsider: outsider!, projects: { web: web!.id, brand: brand!.id, internal: internal!.id } };
}

type Seed = { ws: string; user: string; at: string; seconds: number; project?: string | null; billable?: boolean; description?: string };
async function seed(rows: Seed[]) {
  await db.insert(schema.timeEntries).values(
    rows.map((r) => {
      const startedAt = new Date(r.at);
      return {
        workspaceId: r.ws,
        userId: r.user,
        projectId: r.project ?? null,
        billable: r.billable ?? false,
        description: r.description ?? "",
        startedAt,
        endedAt: new Date(startedAt.getTime() + r.seconds * 1000),
        durationSeconds: r.seconds,
      };
    }),
  );
}

function as(person: Person, workspaceId: string, role: Context["role"]) {
  current.ctx = { user: { id: person.id, name: person.name, email: "x@example.test", timezone: TZ, prefs: DEFAULT_PREFERENCES }, workspace: { id: workspaceId, name: "W" }, role, sessionId: "s" };
}

async function report(input: Partial<Parameters<typeof getSummaryReport>[0]> = {}) {
  const r = await getSummaryReport({ from: "2026-11-02", to: "2026-11-08", group: "project", sub: null, ...input });
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return r.value;
}

const sumOf = (xs: { seconds: number }[]) => xs.reduce((n, x) => n + x.seconds, 0);

describe("getSummaryReport", () => {
  let w: World;
  beforeAll(async () => {
    w = await makeWorld();
    await seed([
      { ws: w.wsA, user: w.ann.id, at: "2026-11-02T15:00:00Z", seconds: 3600 + 7, project: w.projects.web, billable: true, description: "Wireframes" },
      { ws: w.wsA, user: w.ann.id, at: "2026-11-03T15:00:00Z", seconds: 1800 + 3, project: w.projects.web, billable: false, description: "Wireframes" },
      { ws: w.wsA, user: w.bob.id, at: "2026-11-04T15:00:00Z", seconds: 5400 + 1, project: w.projects.brand, billable: true, description: "Logo" },
      { ws: w.wsA, user: w.bob.id, at: "2026-11-05T15:00:00Z", seconds: 600 + 9, project: w.projects.internal, billable: false, description: "Planning" },
      { ws: w.wsA, user: w.ann.id, at: "2026-11-06T15:00:00Z", seconds: 900 + 2, project: null, billable: false, description: "" },
      { ws: w.wsA, user: w.owner.id, at: "2026-11-06T16:00:00Z", seconds: 1200 + 5, project: w.projects.brand, billable: true, description: "Logo" },
      { ws: w.wsB, user: w.outsider.id, at: "2026-11-04T15:00:00Z", seconds: 99_999, project: null, billable: true, description: "Other workspace" },
    ]);
    await db.insert(schema.timeEntries).values({ workspaceId: w.wsA, userId: w.admin.id, startedAt: new Date("2026-11-04T12:00:00Z") });
  });

  it("groups by project; every group is in whole seconds and the groups add up exactly to the total", async () => {
    as(w.owner, w.wsA, "owner");
    const r = await report();
    expect(Object.fromEntries(r.groups.map((g) => [g.label, g.seconds]))).toEqual({
      Website: 3600 + 7 + 1800 + 3,
      Brand: 5400 + 1 + 1200 + 5,
      Internal: 609,
      "(No project)": 902,
    });
    expect(sumOf(r.groups)).toBe(r.totalSeconds);
    expect(r.totalSeconds).toBe(5410 + 6606 + 609 + 902);
    expect(r.billableSeconds).toBe(3607 + 5401 + 1205);
    expect(r.groups.map((g) => g.seconds)).toEqual([...r.groups.map((g) => g.seconds)].sort((a, b) => b - a));
  });

  it("leaves the running timer out", async () => {
    as(w.owner, w.wsA, "owner");
    const r = await report();
    expect(r.totalSeconds).toBe(5410 + 6606 + 609 + 902);
  });

  it("groups by client, putting projectless entries and projects without a client under (No client)", async () => {
    as(w.owner, w.wsA, "owner");
    const r = await report({ group: "client" });
    expect(Object.fromEntries(r.groups.map((g) => [g.label, g.seconds]))).toEqual({ Acme: 5410 + 6606, "(No client)": 609 + 902 });
    expect(r.groups.find((g) => g.label === "(No client)")?.key).toBeNull();
  });

  it("groups by user and nests a second level whose seconds add up to each group", async () => {
    as(w.owner, w.wsA, "owner");
    const r = await report({ group: "user", sub: "project" });
    expect(r.groups.map((g) => g.label).sort()).toEqual(["Ann", "Bob", "Olive Owner"]);
    for (const g of r.groups) expect(sumOf(g.children)).toBe(g.seconds);
    const ann = r.groups.find((g) => g.label === "Ann")!;
    expect(Object.fromEntries(ann.children.map((c) => [c.label, c.seconds]))).toEqual({ Website: 5410, "(No project)": 902 });
    expect(sumOf(r.groups)).toBe(r.totalSeconds);
  });

  it("groups by client with a user sub-group", async () => {
    as(w.owner, w.wsA, "owner");
    const r = await report({ group: "client", sub: "user" });
    const acme = r.groups.find((g) => g.label === "Acme")!;
    expect(Object.fromEntries(acme.children.map((c) => [c.label, c.seconds]))).toEqual({ Ann: 5410, Bob: 5401, "Olive Owner": 1205 });
  });

  it("groups a second level by description, naming an empty one (No description)", async () => {
    as(w.owner, w.wsA, "owner");
    const r = await report({ group: "project", sub: "description" });
    const none = r.groups.find((g) => g.label === "(No project)")!;
    expect(none.children.map((c) => c.label)).toEqual(["(No description)"]);
    const web = r.groups.find((g) => g.label === "Website")!;
    expect(web.children).toMatchObject([{ label: "Wireframes", seconds: 5410 }]);
  });

  it("shows a member only their own entries, and only themselves under User", async () => {
    as(w.ann, w.wsA, "member");
    const mine = await report({ group: "user" });
    expect(mine.groups).toMatchObject([{ label: "Ann", seconds: 5410 + 902 }]);
    expect(mine.totalSeconds).toBe(5410 + 902);
    const byProject = await report();
    expect(byProject.groups.map((g) => g.label).sort()).toEqual(["(No project)", "Website"]);
  });

  it("shows an admin the whole workspace", async () => {
    as(w.admin, w.wsA, "admin");
    expect((await report({ group: "user" })).groups).toHaveLength(3);
  });

  it("never includes another workspace's entries", async () => {
    as(w.outsider, w.wsB, "owner");
    const r = await report();
    expect(r.totalSeconds).toBe(99_999);
    as(w.owner, w.wsA, "owner");
    expect((await report()).totalSeconds).toBe(5410 + 6606 + 609 + 902);
  });

  it("is empty when nothing was tracked in the range", async () => {
    as(w.owner, w.wsA, "owner");
    expect(await report({ from: "2026-01-05", to: "2026-01-11" })).toEqual({
      totalSeconds: 0,
      billableSeconds: 0,
      groups: [],
      amounts: { currency: "USD", total: { minor: 0, unpricedSeconds: 0 } },
    });
  });

  it("rejects a bad range or group", async () => {
    as(w.owner, w.wsA, "owner");
    expect((await getSummaryReport({ from: "2026-11-08", to: "2026-11-02", group: "project", sub: null })).ok).toBe(false);
    expect((await getSummaryReport({ from: "nope", to: "2026-11-02", group: "project", sub: null })).ok).toBe(false);
    expect((await getSummaryReport({ from: "2026-11-02", to: "2026-11-08", group: "task" as never, sub: null })).ok).toBe(false);
  });
});

describe("project rows carry their client", () => {
  it("names each project's client, (No client) for a clientless project, nothing for entries with no project", async () => {
    const w = await makeWorld();
    await seed([
      { ws: w.wsA, user: w.ann.id, at: "2026-11-02T15:00:00Z", seconds: 600, project: w.projects.web },
      { ws: w.wsA, user: w.ann.id, at: "2026-11-03T15:00:00Z", seconds: 500, project: w.projects.internal },
      { ws: w.wsA, user: w.ann.id, at: "2026-11-04T15:00:00Z", seconds: 400, project: null },
    ]);
    as(w.owner, w.wsA, "owner");
    const r = await report();
    expect(r.groups.map((g) => [g.label, g.secondary])).toEqual([
      ["Website", "Acme"],
      ["Internal", "(No client)"],
      ["(No project)", null],
    ]);
    const nested = await report({ group: "user", sub: "project" });
    expect(nested.groups[0]!.children.map((c) => [c.label, c.secondary])).toEqual([
      ["Website", "Acme"],
      ["Internal", "(No client)"],
      ["(No project)", null],
    ]);
    expect((await report({ group: "client" })).groups.every((g) => g.secondary === null)).toBe(true);
    const underClient = await report({ group: "client", sub: "project" });
    expect(underClient.groups.flatMap((g) => g.children).map((c) => c.secondary)).toEqual([null, null, null]);
  });

  it("keeps same-named projects of different clients as separate rows, sorted by project then client on equal time", async () => {
    const w = await makeWorld();
    const [zed, abe] = await db
      .insert(schema.clients)
      .values([{ workspaceId: w.wsA, name: "Zed Ltd" }, { workspaceId: w.wsA, name: "Abe Inc" }])
      .returning({ id: schema.clients.id });
    const [pZed, pAbe, pNone] = await db
      .insert(schema.projects)
      .values([
        { workspaceId: w.wsA, clientId: zed!.id, name: "Bookkeeping", color: "#2563eb" },
        { workspaceId: w.wsA, clientId: abe!.id, name: "Bookkeeping", color: "#2563eb" },
        { workspaceId: w.wsA, clientId: null, name: "Bookkeeping", color: "#2563eb" },
      ])
      .returning({ id: schema.projects.id });
    await seed([pZed, pAbe, pNone].map((p, i) => ({ ws: w.wsA, user: w.ann.id, at: `2026-11-0${2 + i}T15:00:00Z`, seconds: 1000, project: p!.id })));
    as(w.owner, w.wsA, "owner");
    const r = await report();
    expect(r.groups.map((g) => [g.label, g.secondary, g.seconds])).toEqual([
      ["Bookkeeping", "(No client)", 1000],
      ["Bookkeeping", "Abe Inc", 1000],
      ["Bookkeeping", "Zed Ltd", 1000],
    ]);
    expect(r.totalSeconds).toBe(3000);
  });
});

describe("the range follows the viewer's time zone", () => {
  it("includes an entry starting 23:30 local on the last day and leaves out one at 00:10 the next day", async () => {
    const w = await makeWorld();
    const last = "2026-11-08";
    await seed([
      { ws: w.wsA, user: w.ann.id, at: new Date(startOfLocalDay("2026-11-09", TZ).getTime() - 30 * 60_000).toISOString(), seconds: 600, description: "late" },
      { ws: w.wsA, user: w.ann.id, at: new Date(startOfLocalDay("2026-11-09", TZ).getTime() + 10 * 60_000).toISOString(), seconds: 300, description: "next day" },
      { ws: w.wsA, user: w.ann.id, at: new Date(startOfLocalDay("2026-11-02", TZ).getTime() + 5 * 60_000).toISOString(), seconds: 60, description: "first day" },
      { ws: w.wsA, user: w.ann.id, at: new Date(startOfLocalDay("2026-11-02", TZ).getTime() - 5 * 60_000).toISOString(), seconds: 30, description: "day before" },
    ]);
    as(w.owner, w.wsA, "owner");
    const r = await report({ from: "2026-11-02", to: last, group: "project", sub: "description" });
    expect(r.groups[0]!.children.map((c) => c.label).sort()).toEqual(["first day", "late"]);
    expect(r.totalSeconds).toBe(660);
  });
});

async function tag(w: World, ws: string, entryDescription: string, names: string[]) {
  const [entry] = await db.select({ id: schema.timeEntries.id }).from(schema.timeEntries).where(and(eq(schema.timeEntries.workspaceId, ws), eq(schema.timeEntries.description, entryDescription)));
  for (const name of names) {
    const [existing] = await db.select({ id: schema.tags.id }).from(schema.tags).where(and(eq(schema.tags.workspaceId, ws), eq(schema.tags.name, name)));
    const tagId = existing?.id ?? (await db.insert(schema.tags).values({ workspaceId: ws, name }).returning({ id: schema.tags.id }))[0]!.id;
    await db.insert(schema.timeEntryTags).values({ workspaceId: ws, timeEntryId: entry!.id, tagId });
  }
}

describe("group by tag", () => {
  let w: World;
  beforeAll(async () => {
    w = await makeWorld();
    await seed([
      { ws: w.wsA, user: w.ann.id, at: "2026-11-02T15:00:00Z", seconds: 3600, project: w.projects.web, billable: true, description: "two tags" },
      { ws: w.wsA, user: w.ann.id, at: "2026-11-03T15:00:00Z", seconds: 1800, project: w.projects.web, description: "one tag" },
      { ws: w.wsA, user: w.bob.id, at: "2026-11-04T15:00:00Z", seconds: 600, project: w.projects.brand, description: "no tags" },
    ]);
    await tag(w, w.wsA, "two tags", ["design", "meeting"]);
    await tag(w, w.wsA, "one tag", ["design"]);
  });

  it("counts an entry in each of its tags' rows, names untagged time (No tag), and keeps the real total", async () => {
    as(w.owner, w.wsA, "owner");
    const r = await report({ group: "tag" });
    expect(r.groups.map((g) => [g.label, g.seconds, g.billableSeconds])).toEqual([
      ["design", 5400, 3600],
      ["meeting", 3600, 3600],
      ["(No tag)", 600, 0],
    ]);
    expect(r.totalSeconds).toBe(6000);
    expect(r.billableSeconds).toBe(3600);
    expect(sumOf(r.groups)).toBeGreaterThan(r.totalSeconds);
  });

  it("keeps each group's own total real when the second level is tag", async () => {
    as(w.owner, w.wsA, "owner");
    const r = await report({ group: "project", sub: "tag" });
    const web = r.groups.find((g) => g.label === "Website")!;
    expect([web.seconds, web.billableSeconds]).toEqual([5400, 3600]);
    expect(web.children.map((c) => [c.label, c.seconds])).toEqual([
      ["design", 5400],
      ["meeting", 3600],
    ]);
    expect([r.totalSeconds, r.billableSeconds]).toEqual([6000, 3600]);
  });

  it("nests a second level under tags", async () => {
    as(w.owner, w.wsA, "owner");
    const r = await report({ group: "tag", sub: "user" });
    expect(r.groups.map((g) => [g.label, g.children.map((c) => c.label)])).toEqual([
      ["design", ["Ann"]],
      ["meeting", ["Ann"]],
      ["(No tag)", ["Bob"]],
    ]);
    expect(r.totalSeconds).toBe(6000);
  });

  it("shows a member only their own tagged time", async () => {
    as(w.bob, w.wsA, "member");
    const r = await report({ group: "tag" });
    expect(r.groups.map((g) => [g.label, g.seconds])).toEqual([["(No tag)", 600]]);
    expect(r.totalSeconds).toBe(600);
  });
});

describe("getSummaryChart", () => {
  async function chart(from: string, to: string) {
    const r = await getSummaryChart({ from, to });
    if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
    return r.value;
  }

  it("puts each entry on its local day across a DST change, and keeps empty days", async () => {
    const w = await makeWorld();
    // New York springs forward on 2026-03-08: that day is 23 hours long.
    const local = (date: string, minutes: number) => new Date(startOfLocalDay(date, TZ).getTime() + minutes * 60_000).toISOString();
    await seed([
      { ws: w.wsA, user: w.ann.id, at: local("2026-03-08", 0), seconds: 60, billable: true },
      { ws: w.wsA, user: w.ann.id, at: local("2026-03-08", 22 * 60 + 30), seconds: 120 },
      { ws: w.wsA, user: w.ann.id, at: local("2026-03-09", 10), seconds: 300, billable: true },
      { ws: w.wsB, user: w.outsider.id, at: local("2026-03-07", 600), seconds: 999 },
    ]);
    as(w.owner, w.wsA, "owner");
    const c = await chart("2026-03-07", "2026-03-10");
    expect(c.unit).toBe("day");
    expect(c.buckets.map((b) => [b.from, b.seconds, b.billableSeconds])).toEqual([
      ["2026-03-07", 0, 0],
      ["2026-03-08", 180, 60],
      ["2026-03-09", 300, 300],
      ["2026-03-10", 0, 0],
    ]);
  });

  it("sums by week over 31 days, matching the report's total, and scopes a member to their own entries", async () => {
    const w = await makeWorld();
    await seed([
      { ws: w.wsA, user: w.ann.id, at: "2026-03-04T15:00:00Z", seconds: 100 },
      { ws: w.wsA, user: w.ann.id, at: "2026-03-09T15:00:00Z", seconds: 200 },
      { ws: w.wsA, user: w.bob.id, at: "2026-04-07T15:00:00Z", seconds: 400 },
    ]);
    as(w.owner, w.wsA, "owner");
    const c = await chart("2026-03-04", "2026-04-07");
    expect(c.unit).toBe("week");
    expect(c.buckets.map((b) => b.seconds)).toEqual([100, 200, 0, 0, 0, 400]);
    expect(sumOf(c.buckets)).toBe((await report({ from: "2026-03-04", to: "2026-04-07" })).totalSeconds);
    as(w.ann, w.wsA, "member");
    expect(sumOf((await chart("2026-03-04", "2026-04-07")).buckets)).toBe(300);
  });

  it("starts its weeks on the caller's week start", async () => {
    const w = await makeWorld();
    as(w.owner, w.wsA, "owner");
    current.ctx!.user.prefs = { ...DEFAULT_PREFERENCES, weekStart: "sunday" };
    // 2026-03-04 is a Wednesday, so the first bucket is clipped and the next starts on Sunday the 8th.
    const c = await chart("2026-03-04", "2026-04-07");
    expect(c.buckets.slice(0, 2).map((b) => [b.from, b.to])).toEqual([
      ["2026-03-04", "2026-03-07"],
      ["2026-03-08", "2026-03-14"],
    ]);
  });

  it("rejects a bad range", async () => {
    const w = await makeWorld();
    as(w.owner, w.wsA, "owner");
    expect((await getSummaryChart({ from: "2026-11-08", to: "2026-11-02" })).ok).toBe(false);
  });
});

describe("a group shows its 50 largest descriptions and sums the rest", () => {
  const FOLDED = "Other (12 entries)";
  const range = { from: "2026-11-02", to: "2026-11-08" };
  let w: World;
  /** Website: 60 descriptions, the longer the higher its number. Brand: exactly 50. Internal: 51. */
  beforeAll(async () => {
    w = await makeWorld();
    const entry = (project: string, description: string, seconds: number, billable = false) => ({
      ws: w.wsA,
      user: w.ann.id,
      at: "2026-11-03T15:00:00Z",
      seconds,
      project,
      description,
      billable,
    });
    const named = (project: string, count: number) =>
      Array.from({ length: count }, (_, i) => entry(project, `task ${String(i + 1).padStart(2, "0")}`, 1000 + (i + 1) * 10, i % 2 === 0));
    await seed([
      ...named(w.projects.web, 60),
      // Two more entries of the shortest: the row counts entries, not descriptions.
      entry(w.projects.web, "task 01", 5, true),
      entry(w.projects.web, "task 01", 6),
      ...named(w.projects.brand, 50),
      ...named(w.projects.internal, 50),
      entry(w.projects.internal, "", 9000),
    ]);
  });

  async function both(input: Pick<Parameters<typeof getSummaryReport>[0], "group" | "sub">) {
    const shown = await getSummaryReport({ ...range, ...input });
    const full = await getSummaryReport({ ...range, ...input }, { everyDescription: true });
    if (!shown.ok || !full.ok) throw new Error("expected both reports");
    return { shown: shown.value, full: full.value };
  }
  const billableOf = (xs: { billableSeconds: number }[]) => xs.reduce((n, x) => n + x.billableSeconds, 0);
  const groupNamed = (r: { groups: { label: string; children: { label: string; seconds: number }[] }[] }, label: string) => r.groups.find((g) => g.label === label)!;

  it("keeps the 50 largest in order and puts the rest last, however much it adds up to", async () => {
    as(w.owner, w.wsA, "owner");
    const { shown, full } = await both({ group: "project", sub: "description" });
    const web = groupNamed(shown, "Website");
    expect(web.children).toHaveLength(51);
    expect(web.children.slice(0, 50)).toEqual(groupNamed(full, "Website").children.slice(0, 50));
    expect(web.children[0]!.label).toBe("task 60");
    expect(web.children[49]!.label).toBe("task 11");
    // 12 entries: one each of task 02 to 10, and three of task 01.
    expect(web.children[50]).toMatchObject({ key: null, label: FOLDED, folded: 12, seconds: sumOf(groupNamed(full, "Website").children.slice(50)) });
    expect(web.children[50]!.seconds).toBeGreaterThan(web.children[0]!.seconds);
  });

  it("leaves a group of 50 as it was, and folds the one entry of a group of 51", async () => {
    as(w.owner, w.wsA, "owner");
    const { shown, full } = await both({ group: "project", sub: "description" });
    expect(groupNamed(shown, "Brand")).toEqual(groupNamed(full, "Brand"));
    const internal = groupNamed(shown, "Internal").children;
    expect(internal.map((c) => c.label).slice(0, 2)).toEqual(["(No description)", "task 50"]);
    expect(internal.at(-1)).toMatchObject({ label: "Other (1 entry)", seconds: 1010 });
  });

  it.each(["project", "client", "user", "tag"] as const)("by %s: every group's rows add up to it, and no total moves", async (group) => {
    as(w.owner, w.wsA, "owner");
    const { shown, full } = await both({ group, sub: "description" });
    const totals = (r: typeof shown) => r.groups.map((g) => [g.key, g.seconds, g.billableSeconds]);
    expect(totals(shown)).toEqual(totals(full));
    expect([shown.totalSeconds, shown.billableSeconds]).toEqual([full.totalSeconds, full.billableSeconds]);
    for (const g of shown.groups) {
      expect(g.children.length).toBeLessThanOrEqual(51);
      expect([sumOf(g.children), billableOf(g.children)]).toEqual([g.seconds, g.billableSeconds]);
    }
  });

  it("folds descriptions only: 51 projects under a person are all listed", async () => {
    const other = await makeWorld();
    const many = await db
      .insert(schema.projects)
      .values(Array.from({ length: 51 }, (_, i) => ({ workspaceId: other.wsA, name: `P${i}`, color: "#2563eb" })))
      .returning({ id: schema.projects.id });
    await seed(many.map((p, i) => ({ ws: other.wsA, user: other.ann.id, at: "2026-11-03T15:00:00Z", seconds: 100 + i, project: p.id })));
    as(other.owner, other.wsA, "owner");
    expect((await report({ group: "user", sub: "project" })).groups[0]!.children).toHaveLength(51);
  });
});

// New York falls back on 2026-11-01: that day is 25 hours long, and 01:30 happens twice.
describe("a range over the end of daylight saving", () => {
  it("holds every entry of its three local days, in the report and in the chart's days", async () => {
    const w = await makeWorld();
    const at = (instant: string, seconds: number, description: string) => ({ ws: w.wsA, user: w.ann.id, at: instant, seconds, description, project: w.projects.web });
    await seed([
      at("2026-10-31T03:59:00Z", 1, "10-30 23:59 EDT"),
      at("2026-10-31T04:00:00Z", 10, "10-31 00:00 EDT"),
      at("2026-11-01T05:30:00Z", 100, "11-01 01:30 EDT"),
      at("2026-11-01T06:30:00Z", 1000, "11-01 01:30 EST"),
      at("2026-11-03T04:59:00Z", 10_000, "11-02 23:59 EST"),
      at("2026-11-03T05:00:00Z", 100_000, "11-03 00:00 EST"),
    ]);
    as(w.owner, w.wsA, "owner");
    const r = await report({ from: "2026-10-31", to: "2026-11-02", sub: "description" });
    expect(r.totalSeconds).toBe(11_110);
    expect(sumOf(r.groups[0]!.children)).toBe(11_110);
    const chart = await getSummaryChart({ from: "2026-10-31", to: "2026-11-02" });
    if (!chart.ok) throw new Error(chart.error);
    expect(chart.value.buckets.map((b) => [b.from, b.seconds])).toEqual([
      ["2026-10-31", 10],
      ["2026-11-01", 1100],
      ["2026-11-02", 10_000],
    ]);
  });
});

describe("speed", () => {
  it("summarises about 1,500 entries in under 300 ms", async () => {
    const w = await makeWorld();
    const rows: Seed[] = Array.from({ length: 1500 }, (_, i) => ({
      ws: w.wsA,
      user: [w.ann.id, w.bob.id, w.owner.id][i % 3]!,
      at: new Date(Date.UTC(2026, 10, 1, 10) + i * 20 * 60_000).toISOString(),
      seconds: 900 + (i % 17),
      project: [w.projects.web, w.projects.brand, w.projects.internal, null][i % 4],
      billable: i % 2 === 0,
      description: `task ${i % 40}`,
    }));
    for (let i = 0; i < rows.length; i += 500) await seed(rows.slice(i, i + 500));
    as(w.owner, w.wsA, "owner");
    const input = { from: "2026-10-30", to: "2026-12-31", group: "client" as const, sub: "description" as const };
    await report(input);
    const t0 = performance.now();
    const r = await report(input);
    const elapsed = performance.now() - t0;
    expect(r.totalSeconds).toBeGreaterThan(1500 * 900);
    expect(elapsed).toBeLessThan(300);
  });
});
