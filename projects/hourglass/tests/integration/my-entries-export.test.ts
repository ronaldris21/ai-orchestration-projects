// CLK-405: "Download my time entries". The file is personal data, so whose rows it holds is proven here for every role.
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES, type Preferences } from "@/lib/format";
import type { Context } from "@/server/context";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
const reads = vi.hoisted(() => ({ rows: 0, broken: false }));
// A small cap, so the refusal needs 201 rows and not 50,001.
vi.mock("@/lib/reports/csv", async (original) => ({ ...(await original<object>()), MAX_EXPORT_ENTRIES: 200 }));
// Counts the reads of entry rows: past the cap there must be none.
vi.mock("@/server/entry-refs", async (original) => {
  const real = await original<typeof import("@/server/entry-refs")>();
  return {
    ...real,
    loadEntryViews: (...args: Parameters<typeof real.loadEntryViews>) => {
      reads.rows += 1;
      if (reads.broken) return Promise.reject(new Error("the read failed"));
      return real.loadEntryViews(...args);
    },
  };
});
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));

const { downloadMyEntries } = await import("@/app/(app)/profile/actions");
const { detailedCsv } = await import("@/server/export/report-csv");

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { clients, projects, tags, timeEntries, timeEntryTags, workspaceMembers } = schema;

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
  const email = `mine-${id.slice(0, 8)}@example.test`;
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

/** RFC 4180, so the assertions read cells and not text. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "," || (c === "\r" && text[i + 1] === "\n")) {
      rows.at(-1)!.push(cell);
      cell = "";
      if (c === "\r") {
        rows.push([]);
        i++;
      }
    } else cell += c;
  }
  return rows.slice(0, -1);
}

async function download() {
  const file = await downloadMyEntries();
  if (!file.ok) throw new Error(file.error);
  // The BOM is what makes Excel read the file as UTF-8.
  expect(file.csv.startsWith("\uFEFF")).toBe(true);
  const [header, ...rows] = parseCsv(file.csv.slice(1));
  const column = (name: string) => rows.map((r) => r[header!.indexOf(name)]!);
  return { name: file.name, header: header!, rows, column };
}

const HEADER = ["Date", "Start", "End", "Client", "Project", "Description", "Tags", "Billable", "Duration (h:mm:ss)", "Duration (decimal hours)"];
const ROLES = ["owner", "admin", "member"] as const;

/** Three people of every role in one workspace, each also in a second one, each with time in both. */
async function world() {
  const ws = await addWorkspace("Mine");
  const otherWs = await addWorkspace("Mine elsewhere");
  const people = {} as Record<Role, Person>;
  for (const role of ROLES) {
    const person = await addPerson(ws, `The ${role}`, role);
    await db.insert(workspaceMembers).values({ workspaceId: otherWs, userId: person.id, role });
    await addEntries(ws, person.id, [{ at: "2026-11-04T09:00:00Z", description: `${role} here` }]);
    await addEntries(otherWs, person.id, [{ at: "2026-11-04T10:00:00Z", description: `${role} elsewhere` }]);
    people[role] = person;
  }
  return { ws, otherWs, ...people };
}

describe("my time entries as a file", () => {
  let w: Awaited<ReturnType<typeof world>>;
  beforeAll(async () => {
    w = await world();
  });

  it.each(ROLES)("holds only the caller's own entries in the current workspace (%s)", async (role) => {
    actAs(w[role], w.ws);
    expect((await download()).column("Description")).toEqual([`${role} here`]);
    actAs(w[role], w.otherWs);
    expect((await download()).column("Description")).toEqual([`${role} elsewhere`]);
  });

  it("holds every stopped entry, newest first, with no date range and without the running timer", async () => {
    const ws = await addWorkspace("Years");
    const ann = await addPerson(ws, "Ann", "member");
    await addEntries(ws, ann.id, [
      { at: "2000-01-02T09:00:00Z", description: "first" },
      { at: "2027-03-01T09:00:00Z", description: "planned" },
      { at: "2026-11-02T09:00:00Z", description: "middle" },
    ]);
    await db.insert(timeEntries).values({ workspaceId: ws, userId: ann.id, startedAt: new Date("2026-11-05T09:00:00Z"), description: "running" });
    actAs(ann, ws);
    expect((await download()).column("Description")).toEqual(["planned", "middle", "first"]);
  });

  it("reads in each column it shares with the Detailed CSV as that file does, in the profile's time zone", async () => {
    const ws = await addWorkspace("Columns");
    const ann = await addPerson(ws, "Ann", "member");
    const [client] = await db.insert(clients).values({ workspaceId: ws, name: "@Globex, Inc." }).returning();
    const [project] = await db.insert(projects).values({ workspaceId: ws, name: '=1+1 "site"', color: "#2563eb", clientId: client!.id }).returning();
    const [first] = await addEntries(ws, ann.id, [{ at: "2026-11-02T23:00:00Z", seconds: 5400, billable: true, description: "=SUM(A1)\n+second, line 👍", projectId: project!.id }]);
    const tagRows = await db.insert(tags).values(["=evil", "design"].map((name) => ({ workspaceId: ws, name }))).returning();
    await db.insert(timeEntryTags).values(tagRows.map((t) => ({ workspaceId: ws, timeEntryId: first!.id, tagId: t.id })));
    await addEntries(ws, ann.id, [{ at: "2026-11-01T09:00:00Z", seconds: 1200 }]);
    actAs(ann, ws, "Asia/Tokyo", { ...DEFAULT_PREFERENCES, dateFormat: "DD/MM/YYYY", timeFormat: "12h", durationFormat: "decimal" });

    const mine = await download();
    expect(mine.header).toEqual(HEADER);
    expect(mine.rows[0]).toEqual(["2026-11-03", "2026-11-03 08:00", "2026-11-03 09:30", "'@Globex, Inc.", '\'=1+1 "site"', "'=SUM(A1)\n'+second, line 👍", "'=evil;design", "Yes", "1:30:00", "1.500000"]);
    expect(mine.rows[1]).toEqual(["2026-11-01", "2026-11-01 18:00", "2026-11-01 18:20", "", "", "", "", "No", "0:20:00", "0.333333"]);

    const detailed = await detailedCsv({ from: "2026-11-01", to: "2026-11-30" });
    if (!detailed.ok) throw new Error(detailed.error);
    const [header, ...rows] = parseCsv(detailed.value.csv.slice(1));
    const shared = HEADER.map((name) => header!.indexOf(name));
    expect(shared).not.toContain(-1);
    expect(mine.rows).toEqual(rows.map((row) => shared.map((i) => row[i])));
  });

  it("names the file by the day in the profile's time zone and nothing else", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T20:00:00Z") });
    try {
      actAs(w.member, w.ws, "Asia/Tokyo");
      expect((await download()).name).toBe("hourglass-my-time-entries-2026-12-25.csv");
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes the header row only for someone with no time", async () => {
    const ws = await addWorkspace("Empty");
    actAs(await addPerson(ws, "Nia", "member"), ws);
    const file = await download();
    expect(file.header).toEqual(HEADER);
    expect(file.rows).toEqual([]);
  });

  it("writes a file at the cap, and past it says so without reading the rows", async () => {
    const ws = await addWorkspace("Busy");
    const owner = await addPerson(ws, "Busy Owner", "owner");
    await sql`insert into time_entries (workspace_id, user_id, created_by, description, started_at, ended_at, duration_seconds)
      select ${ws}, ${owner.id}, ${owner.id}, 'work ' || n, t, t + interval '1 minute', 60
      from generate_series(1, 200) n, lateral (select timestamptz '2026-01-01Z' + n * interval '5 minutes' as t) at`;
    // A running timer is not in the file, so it does not count towards the cap either.
    await db.insert(timeEntries).values({ workspaceId: ws, userId: owner.id, startedAt: new Date("2026-05-01T09:00:00Z") });
    actAs(owner, ws);
    expect((await download()).rows).toHaveLength(200);

    await addEntries(ws, owner.id, [{ at: "2026-06-01T09:00:00Z" }]);
    reads.rows = 0;
    const refused = await downloadMyEntries();
    expect(refused).toEqual({ ok: false, error: expect.stringContaining("201 time entries and one file holds up to 200") });
    expect(reads.rows).toBe(0);
  });

  // The file is built in memory, and enough text ends the server process for everybody.
  it("writes a file with as much text as it may hold, and refuses one byte more in any column, without reading the rows", async () => {
    const ws = await addWorkspace("Wordy");
    const ann = await addPerson(ws, "Ann", "member");
    // 50 descriptions of 200,000 bytes each, 10 MB in all. "é" is two bytes, so a count of characters would see half.
    await sql`insert into time_entries (workspace_id, user_id, created_by, description, started_at, ended_at, duration_seconds)
      select ${ws}, ${ann.id}, ${ann.id}, repeat('é', 100000), t, t + interval '1 minute', 60
      from generate_series(1, 50) n, lateral (select timestamptz '2026-01-01Z' + n * interval '5 minutes' as t) at`;
    actAs(ann, ws);
    const refusal = { ok: false, error: "Your time entries hold more than 10 MB of text, the most one file takes. Export them in shorter date ranges from Reports, Detailed." };
    const written = async () => {
      const file = await downloadMyEntries();
      return file.ok ? file.csv.split("\r\n").length - 2 : file.error;
    };
    const refused = async () => {
      reads.rows = 0;
      expect(await downloadMyEntries()).toEqual(refusal);
      expect(reads.rows).toBe(0);
    };
    expect(await written()).toBe(50);

    const [one] = await db.select({ id: timeEntries.id }).from(timeEntries).where(eq(timeEntries.workspaceId, ws)).limit(1);
    const setOne = (change: Partial<typeof timeEntries.$inferInsert>) => db.update(timeEntries).set(change).where(eq(timeEntries.id, one!.id));
    await setOne({ description: `${"é".repeat(100_000)}x` });
    await refused();

    // Two bytes under, so a name of three is one too many.
    await setOne({ description: "é".repeat(99_999) });
    expect(await written()).toBe(50);
    const [tag] = await db.insert(tags).values({ workspaceId: ws, name: "abc" }).returning();
    await db.insert(timeEntryTags).values({ workspaceId: ws, timeEntryId: one!.id, tagId: tag!.id });
    await refused();
    await db.delete(timeEntryTags).where(eq(timeEntryTags.timeEntryId, one!.id));

    const [project] = await db.insert(projects).values({ workspaceId: ws, name: "abc", color: "#2563eb" }).returning();
    await setOne({ projectId: project!.id });
    await refused();

    // The project's name alone now fits; its client's name is what tips it over.
    await db.update(projects).set({ name: "a" }).where(eq(projects.id, project!.id));
    expect(await written()).toBe(50);
    const [client] = await db.insert(clients).values({ workspaceId: ws, name: "bc" }).returning();
    await db.update(projects).set({ clientId: client!.id }).where(eq(projects.id, project!.id));
    await refused();
  });

  // A loaded tag costs far more memory than its name has bytes: 2.5 million of them alone take 319 MB.
  it("refuses more than ten tags for each entry a file may hold, however short their names", async () => {
    const ws = await addWorkspace("Tagged");
    const ann = await addPerson(ws, "Ann", "member");
    // The entry limit is 200 here, so 2,000 tags: 50 on each of 40 entries.
    await sql`insert into time_entries (workspace_id, user_id, created_by, description, started_at, ended_at, duration_seconds)
      select ${ws}, ${ann.id}, ${ann.id}, '', t, t + interval '1 minute', 60
      from generate_series(1, 41) n, lateral (select timestamptz '2026-01-01Z' + n * interval '5 minutes' as t) at`;
    await sql`insert into tags (workspace_id, name) select ${ws}, 't' || n from generate_series(1, 50) n`;
    const [first, ...others] = await db.select({ id: timeEntries.id }).from(timeEntries).where(eq(timeEntries.workspaceId, ws)).orderBy(timeEntries.startedAt);
    await sql`insert into time_entry_tags (workspace_id, time_entry_id, tag_id)
      select ${ws}, e.id, t.id from time_entries e join tags t on t.workspace_id = e.workspace_id
      where e.workspace_id = ${ws} and e.id <> ${first!.id}`;
    actAs(ann, ws);
    expect(others).toHaveLength(40);
    expect((await downloadMyEntries()).ok).toBe(true);

    const [tag] = await db.select({ id: tags.id }).from(tags).where(eq(tags.workspaceId, ws)).limit(1);
    await db.insert(timeEntryTags).values({ workspaceId: ws, timeEntryId: first!.id, tagId: tag!.id });
    reads.rows = 0;
    expect(await downloadMyEntries()).toEqual({
      ok: false,
      error: "Your time entries carry more than 2,000 tags in all, the most one file takes. Export them in shorter date ranges from Reports, Detailed.",
    });
    expect(reads.rows).toBe(0);
  });

  // Two files being built at once end the server process, whoever asked for them.
  it("makes one file at a time for the whole server, and a press meanwhile reads no row", async () => {
    const ws = await addWorkspace("Eager");
    const ann = await addPerson(ws, "Ann", "member");
    const bob = await addPerson(ws, "Bob", "member");
    actAs(ann, ws);
    reads.rows = 0;
    const first = downloadMyEntries();
    const again = downloadMyEntries();
    actAs(bob, ws);
    const other = downloadMyEntries();
    const busy = { ok: false, error: "Another file is being made right now. Try again in a moment." };
    expect([await again, await other]).toEqual([busy, busy]);
    expect((await first).ok).toBe(true);
    expect(reads.rows).toBe(1);
    expect((await downloadMyEntries()).ok).toBe(true);
  });

  it("is free for the next file after one that failed", async () => {
    const ws = await addWorkspace("Unlucky");
    actAs(await addPerson(ws, "Ann", "member"), ws);
    reads.broken = true;
    await expect(downloadMyEntries()).rejects.toThrow("the read failed");
    reads.broken = false;
    expect((await downloadMyEntries()).ok).toBe(true);
  });
});
