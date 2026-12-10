// Applies the pending migrations of drizzle/ with timeouts, one transaction per migration, and a non-transactional kind
// for CREATE INDEX CONCURRENTLY. It reads the files and writes `drizzle.__drizzle_migrations` exactly as Drizzle's
// migrate() does (same hash, same created_at, same pending rule), so only the row format is shared: once a concurrently
// migration exists, Drizzle's migrate() can no longer run the folder (docs/operations.md).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type postgres from "postgres";
import { type IndexInfo, type IndexShape, concurrentIndex, parseHeader, probeStatement, shapeDifferences, uniqueIndexProblem } from "./migration-sql";

export type MigrationKind = "transactional" | "concurrently";
export type MigrationTimeouts = { lockTimeoutMs: number; concurrentLockTimeoutMs: number; attempts: number; backoffMs: readonly number[] };
/**
 * A migration waits at most `lockTimeoutMs` for a lock, so a long transaction can't queue every writer behind our DDL.
 * CREATE INDEX CONCURRENTLY only waits for older transactions and blocks no writer, so it may wait longer; a wait that
 * outlasts that is retried, and when every attempt fails the deploy stops before the swap.
 */
export const MIGRATION_TIMEOUTS: MigrationTimeouts = { lockTimeoutMs: 5_000, concurrentLockTimeoutMs: 60_000, attempts: 4, backoffMs: [1_000, 3_000, 9_000] };

export type AppliedMigration = { tag: string; kind: MigrationKind; ms: number; attempts: number };
export type ApplyOptions = {
  timeouts?: Partial<MigrationTimeouts>;
  onApplied?: (m: AppliedMigration) => void;
  onRetry?: (tag: string, attempt: number, err: Error) => void;
};

const LOCK_NOT_AVAILABLE = "55P03";
export const isLockTimeout = (err: unknown): boolean => (err as { code?: string } | null)?.code === LOCK_NOT_AVAILABLE;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

function milliseconds(ms: number): string {
  if (!Number.isInteger(ms) || ms < 0) throw new Error(`timeout must be a non-negative integer of milliseconds, got ${ms}`);
  return `'${ms}ms'`;
}

type Pending = { tag: string; sql: string[]; hash: string; folderMillis: number };

async function pendingMigrations(sql: postgres.Sql, folder: string): Promise<Pending[]> {
  await sql.unsafe("CREATE SCHEMA IF NOT EXISTS drizzle");
  await sql.unsafe("CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)");
  const [last] = await sql<{ created_at: string | null }[]>`select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`;
  const { entries } = JSON.parse(readFileSync(join(folder, "meta", "_journal.json"), "utf8")) as { entries: { tag: string }[] };
  return readMigrationFiles({ migrationsFolder: folder })
    .map((m, i) => ({ tag: entries[i]!.tag, sql: m.sql, hash: m.hash, folderMillis: m.folderMillis }))
    .filter((m) => !last || Number(last.created_at) < m.folderMillis);
}

const record = (sql: postgres.Sql | postgres.TransactionSql, m: Pending) =>
  sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${m.hash}, ${m.folderMillis})`;

async function applyTransactional(sql: postgres.Sql, m: Pending, lockTimeoutMs: number): Promise<void> {
  await sql.begin(async (tx) => {
    await tx.unsafe(`set local lock_timeout = ${milliseconds(lockTimeoutMs)}`);
    for (const stmt of m.sql) await tx.unsafe(stmt);
    await record(tx, m);
  });
}

/** Key columns (not INCLUDE) of an index row `i`, in key order, that are bare: a real column, with the collation and operator
 *  class the table's primary key uses for that column (a PK always has the column's own collation and default class, so a leftover
 *  with `COLLATE`, `text_pattern_ops` or another type's default such as `bpchar_ops` cannot stand in for it). Expressions drop out. */
const plainKeyColumns = (sql: postgres.Sql) => sql`array(
  select a.attname::text from generate_subscripts(i.indkey, 1) s
  join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[s]
  where s < i.indnkeyatts and i.indcollation[s] = a.attcollation
    and not exists (
      select from pg_index p, generate_subscripts(p.indkey, 1) ps
      where p.indrelid = i.indrelid and p.indisprimary and p.indkey[ps] = i.indkey[s]
        and (p.indclass[ps] <> i.indclass[s] or p.indcollation[ps] <> i.indcollation[s]))
  order by s)`;

/** Bare PK columns of public.<table>, in key order; null when there is none or it is deferrable (a transaction may hold duplicates).
 *  Throws when a PK column is not bare, because a list shorter than the PK would weaken the coverage check. */
async function primaryKeyColumns(sql: postgres.Sql, table: string): Promise<string[] | null> {
  const [pk] = await sql<{ keys: string[]; total: number }[]>`
    select ${plainKeyColumns(sql)} as keys, i.indnkeyatts::int as total from pg_index i
    where i.indrelid = to_regclass(format('public.%I', ${table}::text)) and i.indisprimary and i.indimmediate`;
  if (pk && pk.keys.length < pk.total) throw new Error(`the primary key of ${table} has a column that is not a bare column with its own collation and default operator class`);
  return pk?.keys ?? null;
}

/** SQL over a pg_index row `i`: the jsonb IndexShape of that index. Positions of the int2vector/oidvector columns are 0-based. */
const indexShape = (sql: postgres.Sql) => sql`jsonb_build_object(
  'method', (select am.amname from pg_class c join pg_am am on am.oid = c.relam where c.oid = i.indexrelid),
  'unique', i.indisunique,
  'nullsNotDistinct', i.indnullsnotdistinct,
  'constraint', jsonb_build_array(i.indisprimary, i.indisexclusion, i.indimmediate),
  'keys', array(select coalesce(a.attname::text, '') from generate_subscripts(i.indkey, 1) s
    left join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[s] where s < i.indnkeyatts order by s),
  'include', array(select a.attname::text from generate_subscripts(i.indkey, 1) s
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[s] where s >= i.indnkeyatts order by s),
  'collations', array(select i.indcollation[s]::text from generate_subscripts(i.indcollation, 1) s order by s),
  'opclasses', array(select i.indclass[s]::text from generate_subscripts(i.indclass, 1) s order by s),
  'options', array(select i.indoption[s]::int from generate_subscripts(i.indoption, 1) s order by s),
  'expressions', pg_get_expr(i.indexprs, i.indrelid),
  'predicate', pg_get_expr(i.indpred, i.indrelid))`;

/**
 * The shape Postgres gives the migration's own statement on an empty temporary copy of public.<table>: one transaction, the
 * temp table dropped at commit. The copy has the table's column names, types and collations and no indexes, so what it builds
 * is exactly what the statement means, resolved by Postgres's own rules for default operator classes, collations and expressions.
 */
async function requestedShape(sql: postgres.Sql, index: IndexInfo, statement: string): Promise<IndexShape> {
  const probe = await probeStatement(statement);
  const rows = await sql.begin(async (tx) => {
    await tx.unsafe(`create temp table ${ident(index.table)} (like public.${ident(index.table)}) on commit drop`);
    await tx.unsafe(probe);
    return tx<{ shape: IndexShape }[]>`
      select ${indexShape(sql)} as shape from pg_index i where i.indrelid = to_regclass(format('pg_temp.%I', ${index.table}::text))`;
  });
  if (rows.length !== 1) throw new Error(`the migration's statement built ${rows.length} indexes on a probe copy of ${index.table}, expected 1`);
  return rows[0]!.shape;
}

const INSUFFICIENT_PRIVILEGE = "42501";
/** A refused CREATE TEMP TABLE says what the migrator role is missing, in the migration's own words. */
function probeFailure(tag: string, err: unknown): unknown {
  if ((err as { code?: string } | null)?.code !== INSUFFICIENT_PRIVILEGE) return err;
  return new Error(`${tag}: cannot create the temporary probe table that checks a same-named leftover index (42501): the migrator role needs the TEMP privilege on the database; ${(err as Error).message}`, { cause: err });
}

async function applyConcurrently(sql: postgres.Sql, m: Pending, lockTimeoutMs: number): Promise<void> {
  const index = m.sql.length === 1 ? await concurrentIndex(m.sql[0]!) : null;
  if (!index) throw new Error(`${m.tag}: a \`-- concurrently:\` migration holds exactly one CREATE INDEX CONCURRENTLY and nothing else`);
  const primaryKey = index.unique && index.schema === "public" ? await primaryKeyColumns(sql, index.table) : null;
  const refused = uniqueIndexProblem(index, primaryKey);
  if (refused) throw new Error(`${m.tag}: ${refused}`);
  if (index.schema !== "public") throw new Error(`${m.tag}: index ${index.name}: only the public schema is supported (the index is on ${index.schema}.${index.table})`);
  const oid = (name: string) => sql<{ valid: boolean; unique: boolean; partial: boolean; keys: string[]; table_oid: string; shape: IndexShape; def: string }[]>`
    select i.indisvalid as valid, i.indisunique as unique, i.indpred is not null as partial, ${plainKeyColumns(sql)} as keys, i.indrelid::text as table_oid,
      ${indexShape(sql)} as shape, pg_get_indexdef(i.indexrelid) as def
    from pg_index i where i.indexrelid = to_regclass(format('public.%I', ${name}::text))`;
  try {
    await sql.unsafe(`set lock_timeout = ${milliseconds(lockTimeoutMs)}`);
    const requested = await requestedShape(sql, index, m.sql[0]!).catch((err: unknown) => {
      throw probeFailure(m.tag, err);
    });
    // A failed or killed earlier build leaves an INVALID index that IF NOT EXISTS would skip; the planner never reads it.
    const [old] = await oid(index.name);
    if (old && !old.valid) await sql.unsafe(`DROP INDEX CONCURRENTLY IF EXISTS public.${ident(index.name)}`).simple();
    await sql.unsafe(m.sql[0]!).simple();
    const [built] = await oid(index.name);
    if (!built?.valid) throw new Error(`${m.tag}: index ${index.name} is missing or invalid after the build`);
    const [table] = await sql<{ oid: string }[]>`select to_regclass(format('public.%I', ${index.table}::text))::oid::text as oid`;
    if (built.table_oid !== table?.oid) throw new Error(`${m.tag}: index ${index.name} already exists on another table than ${index.table}`);
    // IF NOT EXISTS skips the build when a same-named index is already there: what we found must be what we asked for.
    if (built.unique !== index.unique) throw new Error(`${m.tag}: index ${index.name} exists but is ${built.unique ? "" : "not "}unique; drop it or rename the migration's index`);
    const found = uniqueIndexProblem({ ...index, plainKeys: built.keys, partial: built.partial }, primaryKey);
    if (found) throw new Error(`${m.tag}: a same-named index already exists and does not match: ${found}`);
    const differs = shapeDifferences(built.shape, requested);
    if (differs.length)
      throw new Error(`${m.tag}: a same-named index already exists and does not match: index ${index.name} differs from the migration's statement in ${differs.join(", ")}; found ${built.def}`);
    await record(sql, m);
  } finally {
    await sql.unsafe("reset lock_timeout");
  }
}

/** Runs on a session that already holds MIGRATION_LOCK_KEY. Same pending rule as Drizzle: folderMillis > last created_at. */
export async function applyPending(sql: postgres.Sql, folder: string, opts: ApplyOptions = {}): Promise<AppliedMigration[]> {
  const t = { ...MIGRATION_TIMEOUTS, ...opts.timeouts };
  const applied: AppliedMigration[] = [];
  for (const m of await pendingMigrations(sql, folder)) {
    const kind: MigrationKind = parseHeader(m.sql[0] ?? "").kind === "concurrently" ? "concurrently" : "transactional";
    const started = Date.now();
    for (let attempt = 1; ; attempt++) {
      try {
        await (kind === "concurrently" ? applyConcurrently(sql, m, t.concurrentLockTimeoutMs) : applyTransactional(sql, m, t.lockTimeoutMs));
        applied.push({ tag: m.tag, kind, ms: Date.now() - started, attempts: attempt });
        opts.onApplied?.(applied[applied.length - 1]!);
        break;
      } catch (err) {
        if (!isLockTimeout(err) || attempt >= t.attempts) {
          if (err instanceof Error && !err.message.startsWith(m.tag)) err.message = `${m.tag}: ${err.message}`;
          throw err;
        }
        opts.onRetry?.(m.tag, attempt, err as Error);
        await sleep(t.backoffMs[attempt - 1] ?? t.backoffMs[t.backoffMs.length - 1] ?? 0);
      }
    }
  }
  return applied;
}
