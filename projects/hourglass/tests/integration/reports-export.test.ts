// CLK-23: the CSV export route. Its URL is public, so who sees which rows is checked here, not only on the page.
import { drizzle } from "drizzle-orm/postgres-js";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { clientOptions } from "@/db/client";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES, type Preferences } from "@/lib/format";
import type { Context } from "@/server/context";
import { parseCsv } from "./helpers/parse-csv";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
const database = vi.hoisted(() => ({ slow: null as unknown }));
vi.mock("@/db/client", async (original) => {
  const real = await original<typeof import("@/db/client")>();
  return { ...real, getDb: () => database.slow ?? real.getDb() };
});
// A small cap, so the refusal needs 2,001 rows and not 50,001.
vi.mock("@/lib/reports/csv", async (original) => ({ ...(await original<object>()), MAX_EXPORT_ENTRIES: 2000 }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));

const { GET } = await import("@/app/(app)/reports/export/route");
const { getDetailedReport, getSummaryReport, getWeeklyReport } = await import("@/server/reports");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { clients, projects, tags, timeEntries, timeEntryTags, workspaceMembers } = schema;
const RANGE = "from=2026-11-02&to=2026-11-08";

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

type Role = "owner" | "admin" | "member";
type Person = { id: string; name: string; email: string; role: Role };

async function addPerson(workspaceId: string, name: string, role: Role): Promise<Person> {
  const id = crypto.randomUUID();
  const email = `csv-${id.slice(0, 8)}@example.test`;
  await db.insert(schema.user).values({ id, name, email, timezone: "UTC" });
  await db.insert(workspaceMembers).values({ workspaceId, userId: id, role });
  return { id, name, email, role };
}

async function addWorkspace(name: string) {
  const [row] = await db.insert(schema.workspaces).values({ name }).returning({ id: schema.workspaces.id });
  return row!.id;
}

function actAs(person: Person, workspaceId: string, timezone = "UTC", prefs: Preferences = DEFAULT_PREFERENCES) {
  const user = { id: person.id, name: person.name, email: person.email, timezone, prefs };
  current.ctx = { user, workspace: { id: workspaceId, name: "Acme Secret Customer" }, role: person.role, sessionId: "s" };
}

type Seed = { at: string; seconds?: number; billable?: boolean; description?: string; projectId?: string };

async function addEntries(workspaceId: string, userId: string, seeds: Seed[]) {
  return db
    .insert(timeEntries)
    .values(
      seeds.map(({ at, seconds = 3600, ...rest }) => ({
        workspaceId,
        userId,
        createdBy: userId,
        startedAt: new Date(at),
        endedAt: new Date(Date.parse(at) + seconds * 1000),
        durationSeconds: seconds,
        ...rest,
      })),
    )
    .returning();
}

const request = (query: string) => GET(new NextRequest(`http://localhost/reports/export?${query}`));

async function download(query: string) {
  const res = await request(query);
  const bytes = new Uint8Array(await res.arrayBuffer());
  expect(res.status, new TextDecoder().decode(bytes)).toBe(200);
  expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const [header, ...rows] = parseCsv(new TextDecoder().decode(bytes));
  const column = (name: string) => rows.map((r) => r[header!.indexOf(name)]!);
  return { res, header: header!, rows, column, filename: /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] };
}

const seconds = (clock: string) => (clock ? clock.split(":").reduce((n, part) => n * 60 + Number(part), 0) : 0);
const sum = (cells: string[]) => cells.reduce((n, c) => n + seconds(c), 0);

async function world() {
  const ws = await addWorkspace("Export");
  const owner = await addPerson(ws, "Olive Owner", "owner");
  const admin = await addPerson(ws, "Adam Admin", "admin");
  const ann = await addPerson(ws, "Ann", "member");
  const bob = await addPerson(ws, "Bob", "member");
  const [client] = await db.insert(clients).values({ workspaceId: ws, name: "@Globex, Inc." }).returning();
  const [project] = await db.insert(projects).values({ workspaceId: ws, name: '=1+1 "site"', color: "#2563eb", clientId: client!.id }).returning();
  const otherWs = await addWorkspace("Elsewhere");
  const outsider = await addPerson(otherWs, "Out Sider", "owner");

  const [first] = await addEntries(ws, ann.id, [{ at: "2026-11-02T09:00:00Z", seconds: 5400, billable: true, description: "=SUM(A1)\nsecond, line 👍 שלום", projectId: project!.id }]);
  const tagRows = await db.insert(tags).values(["=evil", "design"].map((name) => ({ workspaceId: ws, name }))).returning();
  await db.insert(timeEntryTags).values(tagRows.map((t) => ({ workspaceId: ws, timeEntryId: first!.id, tagId: t.id })));
  // 100 entries of 20 minutes: a third of an hour each, which 2 decimals can't add up, and more than one page of the report.
  await addEntries(ws, ann.id, Array.from({ length: 100 }, (_, i) => ({ at: new Date(Date.parse("2026-11-03T00:00:00Z") + i * 60_000).toISOString(), seconds: 1200 })));
  await addEntries(ws, bob.id, [{ at: "2026-11-04T09:00:00Z", description: "bob's work" }]);
  await addEntries(ws, owner.id, [{ at: "2026-11-09T00:00:00Z", description: "next week" }]);
  await db.insert(timeEntries).values({ workspaceId: ws, userId: owner.id, startedAt: new Date("2026-11-04T09:00:00Z"), description: "running" });
  await addEntries(otherWs, outsider.id, [{ at: "2026-11-03T09:00:00Z", description: "someone else's workspace" }]);
  return { ws, owner, admin, ann, bob, otherWs, outsider, clientId: client!.id, projectId: project!.id };
}

const DETAILED_HEADER = ["Date", "Start", "End", "User", "Email", "Client", "Project", "Description", "Tags", "Billable", "Duration (h:mm:ss)", "Duration (decimal hours)"];

describe("CSV export", () => {
  let w: Awaited<ReturnType<typeof world>>;
  beforeAll(async () => {
    w = await world();
  });

  async function detailed(filtersQuery = "") {
    const report = await getDetailedReport({ from: "2026-11-02", to: "2026-11-08", page: 1 });
    if (!report.ok) throw new Error(report.error);
    return { report: report.value, file: await download(`report=detailed&${RANGE}${filtersQuery}`) };
  }

  it("writes every matching entry, not one page, and adds up to the report's totals", async () => {
    actAs(w.admin, w.ws);
    const { report, file } = await detailed();
    expect(file.header).toEqual(DETAILED_HEADER);
    expect(file.rows).toHaveLength(report.count);
    expect(report.count).toBe(102);
    expect(sum(file.column("Duration (h:mm:ss)"))).toBe(report.totalSeconds);
    expect(file.column("Duration (decimal hours)").reduce((n, c) => n + Number(c), 0)).toBeCloseTo(report.totalSeconds / 3600, 2);
    expect(file.filename).toBe("hourglass-detailed-2026-11-02-2026-11-08.csv");
    expect(file.res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(file.res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("writes each column, with no stored text able to run as a formula", async () => {
    actAs(w.owner, w.ws);
    const { file } = await detailed();
    expect(file.rows.at(-1)).toEqual(["2026-11-02", "2026-11-02 09:00", "2026-11-02 10:30", "Ann", w.ann.email, "'@Globex, Inc.", '\'=1+1 "site"', "'=SUM(A1)\nsecond, line 👍 שלום", "'=evil;design", "Yes", "1:30:00", "1.500000"]);
  });

  it("dates entries in the viewer's time zone, in ISO form whatever their display preferences", async () => {
    actAs(w.owner, w.ws, "Asia/Tokyo", { ...DEFAULT_PREFERENCES, dateFormat: "DD/MM/YYYY", timeFormat: "12h", durationFormat: "decimal" });
    const { file } = await detailed();
    expect(file.rows.at(-1)!.slice(0, 3)).toEqual(["2026-11-02", "2026-11-02 18:00", "2026-11-02 19:30"]);
    expect(file.column("Duration (h:mm:ss)").at(-1)).toBe("1:30:00");
  });

  it("gives a member their own rows and no email column, whatever the URL asks", async () => {
    actAs(w.ann, w.ws);
    const forged = `&workspace=${w.otherWs}&user=${w.bob.id}&userId=${w.owner.id}`;
    const { file } = await detailed(forged);
    expect(file.header).not.toContain("Email");
    expect(new Set(file.column("User"))).toEqual(new Set(["Ann"]));
    expect(file.rows).toHaveLength(101);

    for (const report of ["summary&group=user", "weekly&group=user&idle=1"]) {
      const other = await download(`report=${report}&${RANGE}${forged}`);
      const names = other.rows.map((r) => r[0]);
      expect(names).toEqual(["Ann", "Total"]);
    }
  });

  // The page drops such an id and shows the filter gone. A file would only be wider than the one asked for.
  it("refuses a filter id the caller's workspace can't use, instead of writing more than was asked", async () => {
    const cases = [
      { who: w.outsider, ws: w.otherWs, filter: `client=${w.clientId}` },
      { who: w.outsider, ws: w.otherWs, filter: `project=${w.projectId}` },
      { who: w.admin, ws: w.ws, filter: `team=${w.bob.id},${w.outsider.id}` },
      { who: w.ann, ws: w.ws, filter: `team=${w.bob.id}` },
    ];
    for (const { who, ws, filter } of cases) {
      actAs(who, ws);
      for (const report of ["detailed", "summary", "weekly"]) {
        const res = await request(`report=${report}&${RANGE}&${filter}`);
        expect(res.status, `${report} ${filter}`).toBe(400);
        expect(res.headers.get("content-disposition")).toBeNull();
        expect(await res.text()).toContain("aren't available in this workspace");
      }
    }
  });

  it("says a query that ran out of time did, instead of answering a bare 500", async () => {
    actAs(w.admin, w.ws);
    const locker = postgres(inject("databaseUrl"), { max: 1 });
    const slow = postgres(inject("databaseUrl"), { ...clientOptions({ statementTimeoutMs: 100, idleInTransactionMs: 30_000 }), max: 1 });
    const logged = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      database.slow = drizzle(slow, { schema });
      await locker.begin(async (tx) => {
        await tx`lock table time_entries in access exclusive mode`;
        const res = await request(`report=detailed&${RANGE}`);
        expect(res.status).toBe(503);
        expect(await res.text()).toContain("took too long");
      });
      expect(String(logged.mock.calls[0]?.[0])).toContain('"pgCode":"57014"');
    } finally {
      database.slow = null;
      logged.mockRestore();
      await Promise.all([locker.end(), slow.end()]);
    }
  });

  it("writes only the header for a range with no time", async () => {
    actAs(w.ann, w.ws);
    const file = await download("report=detailed&from=2026-01-01&to=2026-01-07");
    expect(file.header).toEqual(DETAILED_HEADER.filter((name) => name !== "Email"));
    expect(file.rows).toEqual([]);
  });

  it("applies the URL's filters", async () => {
    actAs(w.admin, w.ws);
    const { file } = await detailed(`&team=${w.bob.id}`);
    expect(file.column("Description")).toEqual(["bob's work"]);
    const billable = await download(`report=detailed&${RANGE}&billable=yes`);
    expect(billable.rows).toHaveLength(1);
  });

  it("writes the summary's groups and sub-groups in the screen's order, then the total", async () => {
    actAs(w.admin, w.ws);
    const report = await getSummaryReport({ from: "2026-11-02", to: "2026-11-08", group: "project", sub: "user" });
    if (!report.ok) throw new Error(report.error);
    const file = await download(`report=summary&${RANGE}&group=project&sub=user`);
    expect(file.header).toEqual(["Project", "User", "Duration (h:mm:ss)", "Duration (decimal hours)", "% of total"]);
    expect(file.rows.map((r) => r.slice(0, 3))).toEqual([
      ["(No project)", "", "34:20:00"],
      ["(No project)", "Ann", "33:20:00"],
      ["(No project)", "Bob", "1:00:00"],
      ['\'=1+1 "site" - @Globex, Inc.', "", "1:30:00"],
      ['\'=1+1 "site" - @Globex, Inc.', "Ann", "1:30:00"],
      ["Total", "", "35:50:00"],
    ]);
    expect(seconds(file.rows.at(-1)![2]!)).toBe(report.value.totalSeconds);
    expect(file.rows.at(-1)!.slice(3)).toEqual(["35.833333", "100.0%"]);
    expect(file.filename).toBe("hourglass-summary-2026-11-02-2026-11-08.csv");

    const flat = await download(`report=summary&${RANGE}&group=client`);
    expect(flat.header.slice(0, 2)).toEqual(["Client", "Sub-group"]);
    expect(flat.rows.map((r) => r[0])).toEqual(["(No client)", "'@Globex, Inc.", "Total"]);
  });

  it("keeps every description in the summary file where the page folds them, with the same sums", async () => {
    const ws = await addWorkspace("Wordy");
    const owner = await addPerson(ws, "Wordy Owner", "owner");
    await addEntries(ws, owner.id, Array.from({ length: 60 }, (_, i) => ({ at: "2026-11-03T09:00:00Z", seconds: 100 + i, description: `task ${i}` })));
    actAs(owner, ws);
    const report = await getSummaryReport({ from: "2026-11-02", to: "2026-11-08", group: "project", sub: "description" });
    if (!report.ok) throw new Error(report.error);
    const [group] = report.value.groups;
    expect(group!.children).toHaveLength(51);

    const file = await download(`report=summary&${RANGE}&group=project&sub=description`);
    const rows = file.rows.slice(1, -1);
    expect(rows.map((r) => r[1]).sort()).toEqual(Array.from({ length: 60 }, (_, i) => `task ${i}`).sort());
    expect(sum(rows.map((r) => r[2]!))).toBe(group!.seconds);
    expect(seconds(file.rows.at(-1)![2]!)).toBe(report.value.totalSeconds);
  });

  it("writes the weekly grid for the viewer's week start, with its totals", async () => {
    const sunday: Preferences = { ...DEFAULT_PREFERENCES, weekStart: "sunday" };
    actAs(w.admin, w.ws, "UTC", sunday);
    const report = await getWeeklyReport({ day: "2026-11-04", group: "user", idle: true });
    if (!report.ok) throw new Error(report.error);
    const file = await download("report=weekly&from=2026-11-04&to=2026-11-04&group=user&idle=1");
    expect(file.header).toEqual(["User", ...report.value.days, "Total"]);
    expect(file.header[1]).toBe("2026-11-01");
    expect(file.rows.map((r) => r[0])).toEqual([...report.value.rows.map((r) => r.label), "Total"]);
    expect(sum(file.column("Total").slice(0, -1))).toBe(report.value.totalSeconds);
    expect(file.rows.at(-1)!.slice(1)).toEqual(["", "1:30:00", "33:20:00", "1:00:00", "", "", "", "35:50:00"]);
    expect(file.filename).toBe("hourglass-weekly-2026-11-01-2026-11-07.csv");
  });

  it("refuses a request it can't read", async () => {
    actAs(w.admin, w.ws);
    for (const query of [RANGE, `report=payroll&${RANGE}`, `report=detailed&${RANGE}&team=${"x".repeat(30_000)}`]) {
      const res = await request(query);
      expect(res.status, query.slice(0, 80)).toBe(400);
      expect(res.headers.get("content-disposition")).toBeNull();
    }
  });
});

describe("CSV export size", () => {
  async function seeded(count: number) {
    const ws = await addWorkspace("Busy");
    const owner = await addPerson(ws, "Busy Owner", "owner");
    await sql`insert into time_entries (workspace_id, user_id, created_by, description, started_at, ended_at, duration_seconds)
      select ${ws}, ${owner.id}, ${owner.id}, 'work ' || n, t, t + interval '1 minute', 60
      from generate_series(1, ${count}::int) n, lateral (select timestamptz '2026-01-01Z' + n * interval '5 minutes' as t) at`;
    actAs(owner, ws);
  }

  it("downloads 1,500 entries in under 2 s", async () => {
    await seeded(1500);
    const started = performance.now();
    const file = await download("report=detailed&from=2026-01-01&to=2026-12-31");
    expect(performance.now() - started).toBeLessThan(2000);
    expect(file.rows).toHaveLength(1500);
  });

  it("refuses more entries than the cap instead of cutting the file short", async () => {
    await seeded(2001);
    const res = await request("report=detailed&from=2026-01-01&to=2026-12-31");
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("2,001 entries and an export holds up to 2,000");
  });
});
