// CLK-69: workspace-wide started_at ranges (the report queries of CLK-15/20/21/22) must cost in proportion to the range.
// The migration builds time_entries_workspace_started_idx CONCURRENTLY; global-setup migrates the CI database through
// the real runner, so the `-- concurrently:` path runs here.
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

const INDEX = "time_entries_workspace_started_idx";
const sql = postgres(inject("databaseUrl"), { max: 2, onnotice: () => {} });
const RUN = `rpt${Date.now().toString(36)}`;
const WORKSPACES = 10;
const ENTRIES_PER_WORKSPACE = 2_000;

type PlanNode = { "Node Type": string; "Index Name"?: string; Plans?: PlanNode[] };
const nodes = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(nodes)];

beforeAll(async () => {
  await sql`insert into "user" (id, name, email) select ${RUN} || '-u' || g, 'Report user ' || g, ${RUN} || '-u' || g || '@example.test' from generate_series(1, 5) g`;
  await sql`insert into workspaces (name) select ${RUN} || '-ws' || g from generate_series(1, ${WORKSPACES}::int) g`;
  await sql`
    insert into time_entries (workspace_id, user_id, started_at, ended_at, duration_seconds, billable)
    select w.id, ${RUN} || '-u' || (1 + i % 5), s.ts, s.ts + make_interval(secs => 1800), 1800, i % 2 = 0
    from workspaces w
    cross join generate_series(0, ${ENTRIES_PER_WORKSPACE - 1}::int) i
    cross join lateral (select timestamptz '2026-01-01 00:00:00+00' + make_interval(secs => i * 15_600) as ts) s
    where w.name like ${`${RUN}-ws%`}`;
  await sql.unsafe("vacuum analyze time_entries");
});

afterAll(async () => {
  await sql`delete from time_entries where user_id like ${`${RUN}-u%`}`;
  await sql`delete from workspaces where name like ${`${RUN}-ws%`}`;
  await sql`delete from "user" where id like ${`${RUN}-u%`}`;
  await sql.end();
});

describe("reports index on time_entries", () => {
  it("exists with the exact shape and is valid", async () => {
    const [row] = await sql<{ def: string; valid: boolean }[]>`
      select i.indexdef as def, x.indisvalid as valid
      from pg_indexes i join pg_index x on x.indexrelid = to_regclass(format('%I.%I', i.schemaname, i.indexname))
      where i.schemaname = 'public' and i.tablename = 'time_entries' and i.indexname = ${INDEX}`;
    expect(row?.def).toBe(
      `CREATE INDEX ${INDEX} ON public.time_entries USING btree (workspace_id, started_at) INCLUDE (user_id, duration_seconds, billable)`,
    );
    expect(row?.valid).toBe(true);
  });

  it("serves a one-workspace, one-month summary (Q8) from the index", async () => {
    const [ws] = await sql<{ id: string }[]>`select id from workspaces where name = ${`${RUN}-ws1`}`;
    const [{ "QUERY PLAN": plan }] = await sql<{ "QUERY PLAN": [{ Plan: PlanNode }] }[]>`
      explain (format json)
      select user_id, sum(duration_seconds) from time_entries
      where workspace_id = ${ws!.id} and started_at >= '2026-06-01' and started_at < '2026-07-01' group by user_id`;
    const used = nodes(plan[0].Plan).map((n) => n["Index Name"]);
    expect(used).toContain(INDEX);
  });
});
