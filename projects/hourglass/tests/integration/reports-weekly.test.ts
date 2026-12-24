// CLK-22: the weekly report's aggregation. Which entries it counts is buildEntryFilter's job (reports-filters.test.ts);
// these cover the day each one lands on, the grid's totals, members without time and what a member can see.
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES, type Preferences } from "@/lib/format";
import { NO_FILTERS, type ReportFilterState } from "@/lib/reports/filters";
import type { Context } from "@/server/context";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));

const { getSummaryReport, getWeeklyReport } = await import("@/server/reports");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
/** Monday 2026-11-02 to Sunday 2026-11-08. */
const MONDAY = "2026-11-02";
const WEEK = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08"];

type Person = { id: string; name: string };
let wsA: string;
let wsB: string;
let owner: Person;
let admin: Person;
let ann: Person;
let idle: Person;
let former: Person;
let outsider: Person;
let web: string;
let internal: string;

async function addUser(name: string): Promise<Person> {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name, email: `week-${id.slice(0, 8)}@example.test`, timezone: "UTC" });
  return { id, name };
}

async function addWorkspace(name: string) {
  const [row] = await db.insert(schema.workspaces).values({ name }).returning({ id: schema.workspaces.id });
  return row!.id;
}

async function seed(user: Person, start: string, seconds: number, projectId: string | null = null, billable = false, workspaceId = wsA) {
  const startedAt = new Date(start);
  await db.insert(schema.timeEntries).values({
    workspaceId,
    userId: user.id,
    projectId,
    billable,
    startedAt,
    endedAt: new Date(startedAt.getTime() + seconds * 1000),
    durationSeconds: seconds,
  });
}

beforeAll(async () => {
  process.env.DATABASE_URL = inject("databaseUrl");
  [owner, admin, ann, idle, former, outsider] = (await Promise.all(["Olive Owner", "Adam Admin", "Ann", "Ivy Idle", "Fred Former", "Out Sider"].map(addUser))) as [Person, Person, Person, Person, Person, Person];
  wsA = await addWorkspace("A");
  wsB = await addWorkspace("B");
  await db.insert(schema.workspaceMembers).values([
    { workspaceId: wsA, userId: owner.id, role: "owner" },
    { workspaceId: wsA, userId: admin.id, role: "admin" },
    { workspaceId: wsA, userId: ann.id, role: "member" },
    { workspaceId: wsA, userId: idle.id, role: "member" },
    { workspaceId: wsB, userId: outsider.id, role: "owner" },
  ]);
  const [acme] = await db.insert(schema.clients).values({ workspaceId: wsA, name: "Acme" }).returning({ id: schema.clients.id });
  const projects = await db
    .insert(schema.projects)
    .values([
      { workspaceId: wsA, clientId: acme!.id, name: "Website", color: "#2563eb" },
      { workspaceId: wsA, clientId: null, name: "Internal", color: "#ea580c" },
    ])
    .returning({ id: schema.projects.id });
  [web, internal] = projects.map((p) => p.id) as [string, string];

  // Each duration is a power of two, or an hour that the others can't add up to, so a sum names exactly the entries in it.
  await seed(owner, "2026-11-02T09:00:00Z", 1, web, true);
  await seed(owner, "2026-11-02T13:00:00Z", 2, web);
  await seed(ann, "2026-11-03T23:30:00Z", 3600, web, true); // ends on Wednesday
  await seed(ann, "2026-11-04T10:00:00Z", 8, internal);
  await seed(former, "2026-11-06T10:00:00Z", 16);
  await seed(owner, "2026-11-08T23:00:00Z", 32, internal); // Sunday 18:00 in New York
  await seed(owner, "2026-11-09T02:00:00Z", 64, internal); // Monday in UTC, Sunday evening in New York
  await seed(owner, "2026-11-02T02:00:00Z", 128); // Monday in UTC, Sunday Nov 1 (the 25-hour day) in New York
  await seed(outsider, "2026-11-04T10:00:00Z", 4096, null, false, wsB);
  // A running timer has no duration yet.
  await db.insert(schema.timeEntries).values({ workspaceId: wsA, userId: admin.id, startedAt: new Date("2026-11-05T09:00:00Z") });
});

afterAll(async () => {
  await sql.end();
});

function as(person: Person, role: Context["role"], timezone = "UTC", weekStart: Preferences["weekStart"] = "monday") {
  current.ctx = { user: { id: person.id, name: person.name, email: "x@example.test", timezone, prefs: { ...DEFAULT_PREFERENCES, weekStart } }, workspace: { id: wsA, name: "A" }, role, sessionId: "s" };
}

async function weekly(options: { day?: string; group?: "project" | "user"; idle?: boolean; filters?: Partial<ReportFilterState> } = {}) {
  const { day = MONDAY, group = "project", idle = false, filters } = options;
  const result = await getWeeklyReport({ day, group, idle, filters: { ...NO_FILTERS, ...filters } });
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

/** Each row as [label, its seven cells, its total]. */
const table = (report: Awaited<ReturnType<typeof weekly>>) => report.rows.map((r) => [r.label, r.days, r.totalSeconds]);

describe("getWeeklyReport", () => {
  it("sums each project's time on the day it started, with row, day and grand totals", async () => {
    as(owner, "owner");
    const report = await weekly();
    expect(report.days).toEqual(WEEK);
    expect(table(report)).toEqual([
      ["(No project)", [128, 0, 0, 0, 16, 0, 0], 144],
      ["Internal", [0, 0, 8, 0, 0, 0, 32], 40],
      ["Website", [3, 3600, 0, 0, 0, 0, 0], 3603],
    ]);
    expect(report.rows.map((r) => r.secondary)).toEqual([null, "(No client)", "Acme"]);
    expect(report.dayTotals).toEqual([131, 3600, 8, 0, 16, 0, 32]);
    expect(report.totalSeconds).toBe(3787);
  });

  it("counts an entry that crosses midnight on its start day", async () => {
    as(ann, "member");
    const website = (await weekly()).rows.find((r) => r.label === "Website")!;
    expect(website.days).toEqual([0, 3600, 0, 0, 0, 0, 0]);
  });

  it("answers the week that holds the day asked for", async () => {
    as(owner, "owner");
    for (const day of ["2026-11-05", "2026-11-08"]) expect((await weekly({ day })).days).toEqual(WEEK);
    expect((await weekly({ day: "2026-11-09" })).totalSeconds).toBe(64);
  });

  it("cuts the week and its days in the caller's time zone, across the end of daylight saving time", async () => {
    as(owner, "owner", "America/New_York");
    const report = await weekly();
    // Gone: the 128s of Sunday Nov 1. Added: Monday 02:00 UTC, which is still Sunday evening there.
    expect(report.dayTotals).toEqual([3, 3600, 8, 0, 16, 0, 96]);
    const before = await weekly({ day: "2026-10-26" });
    expect(before.dayTotals).toEqual([0, 0, 0, 0, 0, 0, 128]);
  });

  it("starts the week on the caller's week start, across both daylight saving changes", async () => {
    // In New York 2026-03-08 has 23 hours and 2026-11-01 has 25. Both are Sundays.
    await seed(owner, "2026-03-08T04:59:00Z", 1); // Saturday 23:59, the week before
    await seed(owner, "2026-03-08T05:00:00Z", 2); // Sunday 00:00
    await seed(owner, "2026-03-09T04:30:00Z", 4); // Monday 00:30, still Sunday if the day were taken as 24 hours
    await seed(owner, "2026-03-15T03:59:00Z", 8); // Saturday 23:59
    await seed(owner, "2026-03-15T04:00:00Z", 16); // Sunday 00:00, the week after
    as(owner, "owner", "America/New_York", "sunday");
    const spring = await weekly({ day: "2026-03-11" });
    expect(spring.days).toEqual(["2026-03-08", "2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14"]);
    expect(spring.dayTotals).toEqual([2, 4, 0, 0, 0, 0, 8]);
    const autumn = await weekly();
    expect([autumn.days[0], autumn.days[6]]).toEqual(["2026-11-01", "2026-11-07"]);
    expect(autumn.dayTotals).toEqual([128, 3, 3600, 8, 0, 16, 0]);
  });

  it.each<[string, Partial<ReportFilterState>]>([
    ["no filter", {}],
    ["billable only", { billable: true }],
    ["(No project)", { project: ["none"] }],
  ])("has the summary report's total for the same week and filters: %s", async (_name, filters) => {
    for (const group of ["project", "user"] as const) {
      as(owner, "owner", "America/New_York");
      const report = await weekly({ group, filters });
      const summary = await getSummaryReport({ from: MONDAY, to: WEEK[6]!, group: "project", sub: null, filters: { ...NO_FILTERS, ...filters } });
      expect(summary.ok && summary.value.totalSeconds).toBe(report.totalSeconds);
      expect(report.rows.reduce((n, r) => n + r.totalSeconds, 0)).toBe(report.totalSeconds);
      expect(report.dayTotals.reduce((n, s) => n + s, 0)).toBe(report.totalSeconds);
      for (const row of report.rows) expect(row.days.reduce((n, s) => n + s, 0)).toBe(row.totalSeconds);
    }
  });

  it("groups by person, a former member's time included", async () => {
    as(admin, "admin");
    expect(table(await weekly({ group: "user" }))).toEqual([
      ["Ann", [0, 3600, 8, 0, 0, 0, 0], 3608],
      ["Fred Former", [0, 0, 0, 0, 16, 0, 0], 16],
      ["Olive Owner", [131, 0, 0, 0, 0, 0, 32], 163],
    ]);
  });

  it("lists the members without time when an owner or admin asks, and only then", async () => {
    as(owner, "owner");
    const report = await weekly({ group: "user", idle: true });
    expect(report.rows.map((r) => [r.label, r.totalSeconds])).toEqual([
      ["Adam Admin", 0],
      ["Ann", 3608],
      ["Fred Former", 16],
      ["Ivy Idle", 0],
      ["Olive Owner", 163],
    ]);
    expect(report.totalSeconds).toBe(3787);
    // Grouping by project has no members to list.
    expect((await weekly({ idle: true })).rows).toHaveLength(3);
  });

  it("narrows the members without time by the team filter", async () => {
    as(admin, "admin");
    const report = await weekly({ group: "user", idle: true, filters: { team: [idle.id, ann.id] } });
    expect(report.rows.map((r) => r.label)).toEqual(["Ann", "Ivy Idle"]);
  });

  it("ignores a team id from outside the workspace, for time and for members without it", async () => {
    as(owner, "owner");
    const report = await weekly({ group: "user", idle: true, filters: { team: [outsider.id] } });
    expect(report.rows.map((r) => r.label)).not.toContain("Out Sider");
    expect(report.totalSeconds).toBe(3787);
  });

  it("shows a member only their own time, whatever the input asks for", async () => {
    as(ann, "member");
    const byUser = await weekly({ group: "user", idle: true, filters: { team: [owner.id, idle.id] } });
    expect(table(byUser)).toEqual([["Ann", [0, 3600, 8, 0, 0, 0, 0], 3608]]);
    const byProject = await weekly({ filters: { team: [owner.id] } });
    expect(byProject.totalSeconds).toBe(3608);
    expect(byProject.dayTotals).toEqual([0, 3600, 8, 0, 0, 0, 0]);
  });

  it("gives a member with no time no rows at all, not even with idle asked for", async () => {
    as(idle, "member");
    const report = await weekly({ group: "user", idle: true, filters: { team: [ann.id] } });
    expect(report.rows).toEqual([]);
    expect(report.totalSeconds).toBe(0);
  });

  it("refuses a day that isn't a date", async () => {
    as(owner, "owner");
    for (const day of ["last week", "2026-02-30", "3000-01-01"]) {
      expect((await getWeeklyReport({ day, group: "project", idle: false })).ok).toBe(false);
    }
  });
});
