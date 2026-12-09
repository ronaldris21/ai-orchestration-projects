// Proof that a seed only adds rows: a multiset of md5(row) per table, taken before and after. Counts alone can't
// tell an UPDATE from nothing, and an insert can hide a delete.
import type postgres from "postgres";

/** "schema.table" to md5(row::text) to how many rows have that digest. */
export type RowDigests = Record<string, Map<string, number>>;

/** Every base table of every non-system schema, the same list the deploy's row counts use. */
export async function rowDigests(sql: postgres.Sql): Promise<RowDigests> {
  const tables = await sql<{ s: string; t: string }[]>`
    select table_schema as s, table_name as t from information_schema.tables
    where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')
    order by 1, 2`;
  const out: RowDigests = {};
  for (const { s, t } of tables) {
    const rows = await sql<{ h: string; n: number }[]>`select md5(x::text) as h, count(*)::int as n from ${sql(s)}.${sql(t)} x group by 1`;
    out[`${s}.${t}`] = new Map(rows.map((r) => [r.h, r.n]));
  }
  return out;
}

const size = (m: ReadonlyMap<string, number> | undefined): number => [...(m?.values() ?? [])].reduce((a, b) => a + b, 0);

/**
 * What is wrong between two snapshots, one line per table, naming tables and counts only (never a digest or a row).
 * `superset`: every row that was there is still there, and the table grew by `inserted[table]` (default 0). `equal`:
 * nothing changed at all.
 */
export function digestProblems(before: RowDigests, after: RowDigests, o: { mode: "superset" | "equal"; inserted?: Record<string, number> }): string[] {
  const problems: string[] = [];
  for (const table of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = before[table];
    const now = after[table];
    let lost = 0;
    for (const [digest, n] of was ?? []) lost += Math.max(0, n - (now?.get(digest) ?? 0));
    const expected = o.mode === "equal" ? 0 : (o.inserted?.[table] ?? 0);
    const added = size(now) - size(was);
    if (lost > 0) problems.push(`${table}: ${lost} existing row${lost === 1 ? "" : "s"} changed or removed`);
    else if (added !== expected) problems.push(`${table}: +${added} rows (expected +${expected})`);
  }
  return problems;
}
