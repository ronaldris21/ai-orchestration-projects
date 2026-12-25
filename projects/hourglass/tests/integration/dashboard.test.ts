// CLK-406: what "My week" adds up. The sums are the report queries' (reports-*.test.ts covers those); these pin whose
// time it is, which week the URL asks for, the day each entry lands on, and that the numbers are the Summary report's.
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES, type Preferences } from "@/lib/format";
import { NO_FILTERS } from "@/lib/reports/filters";
import type { Context } from "@/server/context";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));

const { getMyWeek } = await import("@/server/dashboard");
const { getSummaryReport } = await import("@/server/reports");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
/** A Wednesday; its week is Monday 2026-11-02 to Sunday 2026-11-08. */
const NOW = new Date("2026-11-04T12:00:00Z");
const WEEK = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08"];

type Person = { id: string; name: string };
let wsA: string;
let wsB: string;
let owner: Person;
let ann: Person;
const project: Record<string, string> = {};

async function addUser(name: string): Promise<Person> {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name, email: `myweek-${id.slice(0, 8)}@example.test`, timezone: "UTC" });
  return { id, name };
}

async function addWorkspace(name: string) {
  const [row] = await db.insert(schema.workspaces).values({ name }).returning({ id: schema.workspaces.id });
  return row!.id;
}

type Seed = { project?: string; billable?: boolean; workspaceId?: string };

async function seed(who: Person, start: string, seconds: number | null, { project: name, billable = false, workspaceId = wsA }: Seed = {}) {
  const startedAt = new Date(start);
  await db.insert(schema.timeEntries).values({
    workspaceId,
    userId: who.id,
    projectId: name ? project[name]! : null,
    billable,
    startedAt,
    endedAt: seconds === null ? null : new Date(startedAt.getTime() + seconds * 1000),
    durationSeconds: seconds,
  });
}

function as(who: Person, role: Context["role"], { timezone = "UTC", prefs = {}, workspaceId = wsA }: { timezone?: string; prefs?: Partial<Preferences>; workspaceId?: string } = {}) {
  current.ctx = {
    user: { id: who.id, name: who.name, email: "x@example.test", timezone, prefs: { ...DEFAULT_PREFERENCES, ...prefs } },
    workspace: { id: workspaceId, name: "W" },
    role,
    sessionId: "s",
  };
}

beforeAll(async () => {
  process.env.DATABASE_URL = inject("databaseUrl");
  [owner, ann] = (await Promise.all(["Olive Owner", "Ann"].map(addUser))) as [Person, Person];
  wsA = await addWorkspace("A");
  wsB = await addWorkspace("B");
  await db.insert(schema.workspaceMembers).values([
    { workspaceId: wsA, userId: owner.id, role: "owner" },
    { workspaceId: wsA, userId: ann.id, role: "member" },
    { workspaceId: wsB, userId: owner.id, role: "owner" },
  ]);
  const [acme] = await db.insert(schema.clients).values({ workspaceId: wsA, name: "Acme" }).returning({ id: schema.clients.id });
  const rows = await db
    .insert(schema.projects)
    .values(["One", "Two", "Three", "Four", "Five", "Six"].map((name) => ({ workspaceId: wsA, clientId: name === "One" ? acme!.id : null, name, color: "#2563eb" })))
    .returning({ id: schema.projects.id, name: schema.projects.name });
  for (const row of rows) project[row.name] = row.id;

  // The owner's week: powers of two, so a sum names exactly the entries in it.
  await seed(owner, "2026-11-02T09:00:00Z", 64, { project: "One", billable: true });
  await seed(owner, "2026-11-02T13:00:00Z", 32, { project: "Two" });
  await seed(owner, "2026-11-03T09:00:00Z", 16, { project: "Three", billable: true });
  await seed(owner, "2026-11-04T09:00:00Z", 8);
  await seed(owner, "2026-11-05T09:00:00Z", 4, { project: "Four" });
  await seed(owner, "2026-11-06T09:00:00Z", 2, { project: "Five" });
  await seed(owner, "2026-11-07T09:00:00Z", 1, { project: "Six" });
  // Not the owner's week: the weeks around it, a running timer, a teammate, and the owner's other workspace.
  await seed(owner, "2026-11-01T23:00:00Z", 1000, { project: "One" });
  await seed(owner, "2026-11-09T00:00:00Z", 2000, { project: "One" });
  await seed(owner, "2026-11-04T11:00:00Z", null, { project: "One" });
  await seed(ann, "2026-11-02T09:00:00Z", 4000, { project: "One", billable: true });
  await seed(owner, "2026-11-02T09:00:00Z", 8000, { workspaceId: wsB, billable: true });
});

afterAll(async () => {
  await sql.end();
});

const seconds = (week: Awaited<ReturnType<typeof getMyWeek>>) => week.days.map((d) => d.seconds);

describe("My week", () => {
  it("adds up only the caller's finished entries of the current workspace, an owner's too", async () => {
    as(owner, "owner");
    const week = await getMyWeek({}, NOW);
    expect(week.days.map((d) => d.date)).toEqual(WEEK);
    expect(seconds(week)).toEqual([96, 16, 8, 4, 2, 1, 0]);
    expect({ total: week.totalSeconds, billable: week.billableSeconds }).toEqual({ total: 127, billable: 80 });
  });

  it("names the five projects with most time, the entries without one among them", async () => {
    as(owner, "owner");
    const { projects } = await getMyWeek({}, NOW);
    expect(projects.map((p) => [p.label, p.secondary, p.seconds])).toEqual([
      ["One", "Acme", 64],
      ["Two", "(No client)", 32],
      ["Three", "(No client)", 16],
      ["(No project)", null, 8],
      ["Four", "(No client)", 4],
    ]);
  });

  it("shows a member their own week", async () => {
    as(ann, "member");
    const week = await getMyWeek({}, NOW);
    expect(seconds(week)).toEqual([4000, 0, 0, 0, 0, 0, 0]);
    expect(week.projects.map((p) => [p.label, p.seconds])).toEqual([["One", 4000]]);
  });

  it("answers an empty week with seven empty days and no projects", async () => {
    as(ann, "member");
    const week = await getMyWeek({ week: "2026-10-14" }, NOW);
    expect(week.days.map((d) => d.date)[0]).toBe("2026-10-12");
    expect({ total: week.totalSeconds, billable: week.billableSeconds, projects: week.projects, days: seconds(week) }).toEqual({ total: 0, billable: 0, projects: [], days: [0, 0, 0, 0, 0, 0, 0] });
  });

  it("shows the numbers of the Summary report for the same week and user", async () => {
    as(owner, "owner");
    const week = await getMyWeek({}, NOW);
    const report = await getSummaryReport({ from: WEEK[0]!, to: WEEK[6]!, group: "project", sub: null, filters: { ...NO_FILTERS, team: [owner.id] } });
    if (!report.ok) throw new Error(report.error);
    expect({ total: week.totalSeconds, billable: week.billableSeconds }).toEqual({ total: report.value.totalSeconds, billable: report.value.billableSeconds });
    const named = (g: { key: string | null; label: string; color: string | null; secondary: string | null; seconds: number }) => [g.key, g.label, g.color, g.secondary, g.seconds];
    expect(week.projects.map(named)).toEqual(report.value.groups.slice(0, 5).map(named));
  });

  it.each([
    ["any day of the week", "2026-11-12", "2026-11-09"],
    ["the first value of a repeated one", ["2026-10-19", "2026-11-12"], "2026-10-19"],
    ["no date", "soon", WEEK[0]!],
    ["a date there isn't", "2026-02-30", WEEK[0]!],
    ["a week that starts before the first year reports know", "2000-01-01", WEEK[0]!],
    ["a week that ends after the last year reports know", "2100-12-31", WEEK[0]!],
  ])("takes the week of %s from the URL, else this one", async (_, asked, first) => {
    as(owner, "owner");
    expect((await getMyWeek({ week: asked }, NOW)).days[0]!.date).toBe(first);
  });

  // New York springs forward on Sunday 2026-03-08, a day of 23 hours, which here starts the week.
  it("counts days and the week start in the profile's zone, over a clock change and past midnight", async () => {
    const zoe = await addUser("Zoe Zone");
    await db.insert(schema.workspaceMembers).values({ workspaceId: wsA, userId: zoe.id, role: "member" });
    await seed(zoe, "2026-03-08T04:30:00Z", 1); // Saturday 7th, 23:30: the week before
    await seed(zoe, "2026-03-08T05:00:00Z", 2); // Sunday 8th, 00:00
    await seed(zoe, "2026-03-10T03:30:00Z", 3600); // Monday 9th, 23:30, ends on Tuesday: counts whole on Monday
    await seed(zoe, "2026-03-15T03:59:00Z", 8); // Saturday 14th, 23:59
    await seed(zoe, "2026-03-15T04:00:00Z", 16); // Sunday 15th, 00:00: the week after
    as(zoe, "member", { timezone: "America/New_York", prefs: { weekStart: "sunday" } });

    const week = await getMyWeek({ week: "2026-03-11" }, NOW);
    expect(week.days.map((d) => d.date)).toEqual(["2026-03-08", "2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14"]);
    expect(seconds(week)).toEqual([2, 3600, 0, 0, 0, 0, 8]);
    expect(week.totalSeconds).toBe(3610);
    // "This week" is the zone's too: at 03:00 UTC on Sunday the 15th it is still Saturday there.
    expect((await getMyWeek({}, new Date("2026-03-15T03:00:00Z"))).days[0]!.date).toBe("2026-03-08");
  });
});
