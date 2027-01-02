// CLK-389: the paged lists at the size they are designed for, in this run's throwaway database. It asserts what can't
// flake (50 rows a page, the index the page's sums use) and prints the rows sent and the server time, before (the
// lists as the screens read them today) and after. Times are printed, never asserted.
import { and, eq, isNotNull, sql as raw } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { timeEntries, type WorkspaceRole } from "@/db/schema";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

// Imported after DATABASE_URL is set: the modules' pooled client reads it on first use.
const { getDb } = await import("@/db/client");
const { activeProjectCounts, listClients, pageClients } = await import("@/server/clients");
const { listTags, pageTags } = await import("@/server/tags");
const { listProjects } = await import("@/server/projects");
const { listInvites, pageInvites } = await import("@/server/invites");
const { listMembers, pageMembers } = await import("@/server/members");
const { pageProjects, trackedPerProject } = await import("@/server/project-page");
const { loadPickerCatalog } = await import("@/server/picker-catalog");

const sql = postgres(url, { max: 2, onnotice: () => {} });
const RUN = `ls${Date.now().toString(36)}`;
const INDEX = "time_entries_workspace_project_started_idx";
const RUNS = 20;

const SIZE = { projects: 2_000, clients: 2_000, tags: 2_000, members: 500, invites: 60, entries: 100_000 };
const OTHER = { projects: 200, members: 20, entries: 10_000 };

let ws: string;
let other: string;
const userId = (space: "a" | "b", n: number) => `${RUN}-${space}${String(n).padStart(3, "0")}`;
const ctx = (role: WorkspaceRole, n: number) => ({ workspace: { id: ws }, user: { id: userId("a", n) }, role });

async function fill(workspaceId: string, space: "a" | "b", size: { projects: number; members: number; entries: number }) {
  await sql`
    insert into "user" (id, name, email)
    select ${RUN} || '-' || ${space}::text || lpad(g::text, 3, '0'), 'Person ' || g, ${RUN} || '-' || ${space}::text || g || '@example.test'
    from generate_series(0, ${size.members - 1}::int) g`;
  await sql`
    insert into workspace_members (workspace_id, user_id, role, created_at)
    select ${workspaceId}, ${RUN} || '-' || ${space}::text || lpad(g::text, 3, '0'),
           (case when g = 0 then 'owner' when g < 10 then 'admin' else 'member' end)::workspace_role,
           timestamptz '2025-01-01' + make_interval(mins => g)
    from generate_series(0, ${size.members - 1}::int) g`;
  // Nine projects in ten have a client.
  await sql`
    insert into projects (workspace_id, client_id, name, color)
    select ${workspaceId}, c.id, 'Project ' || lpad(g::text, 4, '0'), '#2563eb'
    from generate_series(0, ${size.projects - 1}::int) g
    left join clients c on c.workspace_id = ${workspaceId} and c.name = 'Client ' || lpad(g::text, 4, '0') and g % 10 <> 9`;
  // One-hour entries, the same number for every project, each project's spread over many people.
  await sql`
    with p as (select id, row_number() over (order by name) - 1 as n from projects where workspace_id = ${workspaceId})
    insert into time_entries (workspace_id, user_id, project_id, started_at, ended_at, duration_seconds)
    select ${workspaceId}, ${RUN} || '-' || ${space}::text || lpad(((i + i / ${size.projects}::int) % ${size.members}::int)::text, 3, '0'),
           p.id, s.ts, s.ts + interval '1 hour', 3600
    from generate_series(0, ${size.entries - 1}::int) i
    join p on p.n = i % ${size.projects}::int
    cross join lateral (select timestamptz '2025-01-01' + make_interval(mins => i * 5) as ts) s`;
}

beforeAll(async () => {
  if (!inject("databaseName").startsWith("ci_")) throw new Error("the scale proof fills only a throwaway ci_* database");
  const [a, b] = await sql<{ id: string }[]>`insert into workspaces (name) values (${`${RUN}-a`}), (${`${RUN}-b`}) returning id`;
  [ws, other] = [a!.id, b!.id];
  await sql`insert into clients (workspace_id, name) select ${ws}, 'Client ' || lpad(g::text, 4, '0') from generate_series(0, ${SIZE.clients - 1}::int) g`;
  await sql`insert into tags (workspace_id, name) select ${ws}, 'Tag ' || lpad(g::text, 4, '0') from generate_series(0, ${SIZE.tags - 1}::int) g`;
  await fill(ws, "a", SIZE);
  await fill(other, "b", OTHER);
  await sql`
    insert into workspace_invites (workspace_id, email, role, token, invited_by, expires_at)
    select ${ws}, ${RUN} || '-invite' || g || '@example.test', 'member', ${RUN} || '-t' || g, ${userId("a", 0)}, now() + interval '7 days'
    from generate_series(1, ${SIZE.invites}::int) g`;
  for (const table of ["time_entries", "projects", "clients", "tags", '"user"', "workspaces", "workspace_members", "workspace_invites"]) {
    await sql.unsafe(`vacuum analyze ${table}`);
  }
});

afterAll(async () => {
  await sql`delete from time_entries where workspace_id in (${ws}, ${other})`;
  // Deleting a user checks time_entries.created_by, which has no index: clear the dead rows first.
  await sql.unsafe("vacuum time_entries");
  await sql`delete from workspaces where id in (${ws}, ${other})`;
  await sql`delete from "user" where id like ${`${RUN}-%`}`;
  await sql.end();
});

/** What the Projects screen of design D reads besides the list: copied from 907ce47b, which `dev` does not have yet. */
async function trackedSecondsByProject(who: ReturnType<typeof ctx>): Promise<Map<string, number>> {
  const where = [eq(timeEntries.workspaceId, who.workspace.id), isNotNull(timeEntries.endedAt), isNotNull(timeEntries.projectId)];
  if (who.role === "member") where.push(eq(timeEntries.userId, who.user.id));
  const rows = await getDb()
    .select({ projectId: timeEntries.projectId, seconds: raw<string>`sum(${timeEntries.durationSeconds})` })
    .from(timeEntries)
    .where(and(...where))
    .groupBy(timeEntries.projectId);
  return new Map(rows.map((r) => [r.projectId!, Number(r.seconds)]));
}

type Sample = { rows: number; ms: number; kb: number };

/** Median time of `RUNS` reads after one to warm up, with what the last one sent. */
async function measure(read: () => Promise<{ sent: unknown; rows: number }>): Promise<Sample> {
  await read();
  const times: number[] = [];
  let last = { sent: null as unknown, rows: 0 };
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now();
    last = await read();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const ms = (times[RUNS / 2 - 1]! + times[RUNS / 2]!) / 2;
  return { rows: last.rows, ms, kb: Buffer.byteLength(JSON.stringify(last.sent)) / 1024 };
}

const list = (read: () => Promise<unknown[]>) => () => read().then((rows) => ({ sent: rows, rows: rows.length }));
const paged = (read: () => Promise<{ rows: unknown[] }>) => () => read().then((page) => ({ sent: page, rows: page.rows.length }));

const show = (name: string, before: Sample | null, after: Sample) => {
  const cells = (s: Sample | null) => (s ? `${s.rows} rows, ${s.ms.toFixed(1)} ms, ${s.kb.toFixed(1)} KB` : "-");
  process.stdout.write(`list-scale | ${name} | before: ${cells(before)} | after: ${cells(after)}\n`);
};

const projectsToday = (who: ReturnType<typeof ctx>) => async () => {
  const [rows, tracked] = await Promise.all([listProjects(who), trackedSecondsByProject(who)]);
  const sent = rows.map((p) => ({ ...p, trackedSeconds: tracked.get(p.id) ?? 0 }));
  return { sent, rows: sent.length };
};

describe(`lists with ${SIZE.projects} projects and ${SIZE.members} members`, () => {
  const admin = () => ctx("admin", 1);

  it("send at most 50 rows a page, with the count of everything", async () => {
    const who = admin();
    const pages = await Promise.all([
      pageProjects(who, { page: 1, sort: "name", dir: "asc" }),
      pageClients(who, { page: 1 }),
      pageTags(who, { page: 1 }),
      pageMembers(getDb(), who, { page: 1 }),
      pageInvites(getDb(), who, { page: 1 }),
    ]);
    expect(pages.map((p) => [p.rows.length, p.count])).toEqual([
      [50, SIZE.projects],
      [50, SIZE.clients],
      [50, SIZE.tags],
      [50, SIZE.members],
      [50, SIZE.invites],
    ]);
  });

  it("add up the same tracked time as the sum over everything, for an admin and for a member", async () => {
    for (const who of [admin(), ctx("member", 42)]) {
      const all = await trackedSecondsByProject(who);
      const byName = await pageProjects(who, { page: 2, sort: "name", dir: "asc" });
      expect(byName.rows.map((r) => r.trackedSeconds)).toEqual(byName.rows.map((r) => all.get(r.id) ?? 0));
      const top = await pageProjects(who, { page: 1, sort: "tracked", dir: "desc" });
      expect(top.rows.map((r) => r.trackedSeconds)).toEqual([...all.values()].sort((a, b) => b - a).slice(0, 50));
    }
  });

  // For a member Postgres may rightly choose the (workspace, user) index, so only an admin's plan is pinned.
  it("sum an admin's page from the (workspace, project) index", async () => {
    const who = admin();
    const page = await pageProjects(who, { page: 3, sort: "name", dir: "asc" });
    const query = trackedPerProject(getDb(), who, page.rows.map((r) => r.id)).toSQL();
    const [row] = await sql.unsafe(`explain (format json) ${query.sql}`, query.params as string[]);
    const plan = JSON.stringify(row!["QUERY PLAN"]);
    process.stdout.write(`list-scale | plan of the page's sums: ${[...plan.matchAll(/"Node Type":"([^"]+)"/g)].map((m) => m[1]).join(" > ")}\n`);
    expect(plan).toContain(`"Index Name":"${INDEX}"`);
  });

  it("measures the Projects page", async () => {
    for (const who of [admin(), ctx("member", 42)]) {
      const before = await measure(projectsToday(who));
      for (const [label, q] of [
        ["by name, page 1", { sort: "name", page: 1 }],
        ["by name, last page", { sort: "name", page: 40 }],
        ["by client, page 1", { sort: "client", page: 1 }],
        ["by tracked, page 1", { sort: "tracked", page: 1 }],
        ["search", { sort: "name", page: 1, search: "Project 19" }],
      ] as const) {
        show(`Projects ${label} (${who.role})`, before, await measure(paged(() => pageProjects(who, { dir: "asc", ...q }))));
      }
    }
  });

  it("measures Clients, Tags, Members, Pending invites and the picker data", async () => {
    const who = admin();
    const clientsToday = async () => {
      const [rows, counts] = await Promise.all([listClients(who), activeProjectCounts(who)]);
      return { sent: rows.map((c) => ({ ...c, activeProjects: counts[c.id] ?? 0 })), rows: rows.length };
    };
    show("Clients", await measure(clientsToday), await measure(paged(() => pageClients(who, { page: 1 }))));
    show("Tags", await measure(list(() => listTags(who))), await measure(paged(() => pageTags(who, { page: 1 }))));
    show("Members", await measure(list(() => listMembers(getDb(), who))), await measure(paged(() => pageMembers(getDb(), who, { page: 1 }))));
    show("Pending invites", await measure(list(() => listInvites(getDb(), who))), await measure(paged(() => pageInvites(getDb(), who, { page: 1 }))));
    const picker = await measure(async () => {
      const data = await loadPickerCatalog(who);
      return { sent: data, rows: data.projects.length + data.tags.length };
    });
    const { projects, tags } = await loadPickerCatalog(who);
    const kb = (value: unknown) => (Buffer.byteLength(JSON.stringify(value)) / 1024).toFixed(1);
    process.stdout.write(
      `list-scale | picker data (unchanged) | ${projects.length} projects ${kb(projects)} KB, ${tags.length} tags ${kb(tags)} KB, ${picker.ms.toFixed(1)} ms\n`,
    );
  });
});
