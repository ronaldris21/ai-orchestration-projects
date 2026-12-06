// Database side of the deploy: production dumps, the rehearsal copy on the testing server, and its checks.
// Dumps and restores run with the Postgres 18 tools inside the database containers, which read their own
// credentials from their env, so no secret is ever on a command line.
import { closeSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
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

/** `pg_dump -Fc` of production into `file`. Written to `<file>.partial` and renamed, so a failed dump never looks whole. */
export async function dumpProduction(file: string): Promise<void> {
  const partial = `${file}.partial`;
  const fd = openSync(partial, "wx", 0o600);
  try {
    const r = await run("docker", ["compose", "-f", COMPOSE_FILE, "exec", "-T", "db-prod", "sh", "-c", 'pg_dump --format=custom -U "$POSTGRES_USER" -d "$POSTGRES_DB"'], {
      stdoutFd: fd,
    });
    if (r.code !== 0) throw new CommandError("pg_dump production", r);
  } catch (err) {
    closeSync(fd);
    rmSync(partial, { force: true });
    throw err;
  }
  closeSync(fd);
  renameSync(partial, file);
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

async function withSql<T>(url: string, fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    return await fn(sql);
  } finally {
    await sql.end();
  }
}

const withTestingAdmin = <T>(fn: (sql: postgres.Sql) => Promise<T>) => withSql(envUrl("testing"), fn);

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

export async function createDatabase(dbName: string): Promise<void> {
  if (!REHEARSAL_NAME.test(dbName)) throw new Error(`refusing to create unexpected database name ${dbName}`);
  await withTestingAdmin((sql) => sql.unsafe(`create database "${dbName}"`));
}

export async function dropDatabase(dbName: string): Promise<void> {
  if (!REHEARSAL_NAME.test(dbName)) throw new Error(`refusing to drop unexpected database name ${dbName}`);
  await withTestingAdmin((sql) => sql.unsafe(`drop database if exists "${dbName}" with (force)`));
}

/** Drops every rehearsal database on the testing server. Only called while holding the deploy lock, so all are orphans. */
export async function sweepRehearsalDbs(): Promise<string[]> {
  return withTestingAdmin(async (sql) => {
    const rows = await sql<{ datname: string }[]>`select datname from pg_database where datname like 'rehearsal\\_%'`;
    const names = rows.map((r) => r.datname).filter((n) => REHEARSAL_NAME.test(n));
    for (const n of names) await sql.unsafe(`drop database if exists "${n}" with (force)`);
    return names;
  });
}

/** Exact row count of every user table, keyed `schema.table`. */
export async function tableCounts(url: string): Promise<TableCounts> {
  return withSql(url, async (sql) => {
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
