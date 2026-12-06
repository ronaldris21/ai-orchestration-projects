// Database side of the deploy: production backups, the rehearsal copy on the testing server, and its checks.
// Dumps and restores run with the Postgres 18 tools inside the database containers, which read their own
// credentials from their env, so no secret is ever on a command line.
import { closeSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { registerCleanup } from "../cleanup";
import { runMigrations } from "../db";
import { readEnvFile } from "../env";
import { COMPOSE_FILE } from "./docker";
import { CommandError, run } from "./exec";
import { REHEARSAL_NAME, type TableCounts } from "./history";

export const envUrl = (env: "testing" | "production"): string => {
  const url = readEnvFile(env).DATABASE_URL;
  if (!url) throw new Error(`DATABASE_URL missing from .env.${env}`);
  return url;
};

type Sql = postgres.Sql | postgres.TransactionSql;

async function withSql<T>(url: string, fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    return await fn(sql);
  } finally {
    await sql.end();
  }
}

/** Exact row count of every user table, keyed `schema.table`. */
async function countTables(sql: Sql): Promise<TableCounts> {
  const tables = await sql<{ s: string; t: string }[]>`
    select table_schema as s, table_name as t from information_schema.tables
    where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')
    order by 1, 2`;
  const out: TableCounts = {};
  for (const { s, t } of tables) {
    const [row] = await sql<{ n: number }[]>`select count(*)::int as n from ${sql(s)}.${sql(t)}`;
    out[`${s}.${t}`] = row?.n ?? 0;
  }
  return out;
}

export const tableCounts = (url: string) => withSql(url, countTables);

/**
 * Backs production up to `file` (pg_dump custom format, mode 600) and returns production's row counts taken in the
 * same snapshot as the dump, so a restore of the file can be checked against them exactly. The dump is written to
 * `<file>.partial` and renamed when complete; a failure or a signal removes the partial file.
 */
export async function backupProduction(file: string): Promise<TableCounts> {
  const partial = `${file}.partial`;
  const unregister = registerCleanup(() => rmSync(partial, { force: true }));
  try {
    return await withSql(envUrl("production"), (sql) =>
      sql.begin("isolation level repeatable read read only", async (tx) => {
        const [snap] = await tx<{ id: string }[]>`select pg_export_snapshot() as id`;
        const counts = await countTables(tx);
        const fd = openSync(partial, "wx", 0o600);
        try {
          const r = await run(
            "docker",
            ["compose", "-f", COMPOSE_FILE, "exec", "-T", "-e", `SNAP=${snap!.id}`, "db-prod", "sh", "-c", 'pg_dump --format=custom --snapshot="$SNAP" -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
            { stdoutFd: fd },
          );
          if (r.code !== 0) throw new CommandError("pg_dump production", r);
        } finally {
          closeSync(fd);
        }
        renameSync(partial, file);
        return counts;
      }),
    );
  } finally {
    rmSync(partial, { force: true });
    unregister();
  }
}

/** Restores a dump into `dbName` on the testing server (owners and grants dropped: roles differ between servers). */
export async function restoreIntoTesting(file: string, dbName: string): Promise<void> {
  const fd = openSync(file, "r");
  try {
    const r = await run(
      "docker",
      ["compose", "-f", COMPOSE_FILE, "exec", "-T", "db-test", "sh", "-c", 'pg_restore --exit-on-error --no-owner --no-privileges -U "$POSTGRES_USER" -d "$1"', "restore", dbName],
      { stdinFd: fd },
    );
    if (r.code !== 0) throw new CommandError(`pg_restore into ${dbName}`, r);
  } finally {
    closeSync(fd);
  }
}

/** URL of `dbName` on the testing server, as seen from the host. */
export function testingDbUrl(dbName: string): string {
  const u = new URL(envUrl("testing"));
  u.pathname = `/${dbName}`;
  return u.toString();
}

/** URL of `dbName` on the testing server, as seen from a container on the compose network. */
export function testingDbUrlInNetwork(dbName: string): string {
  const u = new URL(testingDbUrl(dbName));
  u.hostname = "db-test";
  u.port = "5432";
  return u.toString();
}

// Ownership of a rehearsal database: its run holds a session advisory lock keyed by the name, on the testing server's
// own database, for as long as the copy exists. Postgres releases it when that session ends, crash included, so
// "lock is free" means "no live run owns this copy".
const ownerKey = (sql: postgres.Sql, name: string) => sql`hashtextextended(${`hourglass-rehearsal:${name}`}, 0)`;

export type Rehearsal = { name: string; url: string; drop: () => Promise<void> };

/** Creates `dbName` on the testing server and holds its ownership lock until `drop()` (also run on SIGINT/SIGTERM). */
export async function createRehearsalDb(dbName: string): Promise<Rehearsal> {
  if (!REHEARSAL_NAME.test(dbName)) throw new Error(`refusing to create unexpected database name ${dbName}`);
  const owner = postgres(envUrl("testing"), { max: 1, onnotice: () => {} });
  const [got] = await owner<{ ok: boolean }[]>`select pg_try_advisory_lock(${ownerKey(owner, dbName)}) as ok`;
  if (!got?.ok) {
    await owner.end();
    throw new Error(`rehearsal database ${dbName} is already owned by another run`);
  }
  let dropped = false;
  const drop = async () => {
    if (dropped) return;
    dropped = true;
    unregister();
    try {
      await owner.unsafe(`drop database if exists "${dbName}" with (force)`);
    } finally {
      await owner.end();
    }
  };
  const unregister = registerCleanup(drop);
  try {
    await owner.unsafe(`create database "${dbName}"`);
  } catch (err) {
    await drop();
    throw err;
  }
  return { name: dbName, url: testingDbUrl(dbName), drop };
}

/**
 * Drops rehearsal databases that no live run owns (their ownership lock is free) and returns them. Copies owned by a
 * live run are left alone and listed in `live`.
 */
export async function sweepRehearsalDbs(): Promise<{ dropped: string[]; live: string[] }> {
  return withSql(envUrl("testing"), async (sql) => {
    const rows = await sql<{ datname: string }[]>`select datname from pg_database where datname like 'rehearsal\\_%'`;
    const dropped: string[] = [];
    const live: string[] = [];
    for (const name of rows.map((r) => r.datname).filter((n) => REHEARSAL_NAME.test(n))) {
      const [got] = await sql<{ ok: boolean }[]>`select pg_try_advisory_lock(${ownerKey(sql, name)}) as ok`;
      if (!got?.ok) {
        live.push(name);
        continue;
      }
      try {
        await sql.unsafe(`drop database if exists "${name}" with (force)`);
        dropped.push(name);
      } finally {
        await sql`select pg_advisory_unlock(${ownerKey(sql, name)})`;
      }
    }
    return { dropped, live };
  });
}

/** How many migrations the database has recorded, and how many the commit's drizzle/ journal has. */
export async function migrationState(url: string, migrationsFolder: string): Promise<{ recorded: number; inJournal: number }> {
  const journal = JSON.parse(readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8")) as { entries: unknown[] };
  const recorded = await withSql(url, async (sql) => {
    const [t] = await sql<{ t: string | null }[]>`select to_regclass('drizzle.__drizzle_migrations')::text as t`;
    if (!t?.t) return 0;
    const [row] = await sql<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`;
    return row?.n ?? 0;
  });
  return { recorded, inJournal: journal.entries.length };
}

export { runMigrations };
