// Database side of the deploy: production backups, the rehearsal copy on the testing server, and its checks.
// Dumps and restores run with the Postgres 18 tools inside the database containers, which read their own
// credentials from their env, so no secret is ever on a command line.
import { closeSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { registerCleanup } from "../cleanup";
import { runRoleOf } from "../app-role";
import { type DbOwner, parseOwner, runMigrations } from "../db";
import { readEnvFile } from "../env";
import { HOST, pidAlive } from "../proc";
import { COMPOSE_FILE } from "./docker";
import { CommandError, run } from "./exec";
import type { ApplyOptions } from "../migrate";
import { parseHeader } from "../migration-sql";
import { REHEARSAL_NAME, type TableCounts } from "./history";

export const envUrl = (env: "testing" | "production"): string => {
  const url = readEnvFile(env).DATABASE_URL;
  if (!url) throw new Error(`DATABASE_URL missing from .env.${env}`);
  return url;
};

type Sql = postgres.Sql | postgres.TransactionSql;

export async function withSql<T>(url: string, fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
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

/** A database the deploy treats as production: its URL, its compose container and its name inside that container. */
export type DbTarget = { url: string; container: "db-prod" | "db-test"; dbName: string };

export const productionDb = (): DbTarget => {
  const url = envUrl("production");
  return { url, container: "db-prod", dbName: decodeURIComponent(new URL(url).pathname.slice(1)) };
};

/**
 * Backs production (or a stand-in `db`) up to `file` (pg_dump custom format, mode 600) and returns production's row counts taken in the
 * same snapshot as the dump, so a restore of the file can be checked against them exactly. The dump is written to
 * `<file>.partial` and renamed when complete; a failure or a signal removes the partial file.
 */
export async function backupProduction(file: string, db: DbTarget = productionDb()): Promise<TableCounts> {
  const partial = `${file}.partial`;
  const unregister = registerCleanup(() => rmSync(partial, { force: true }));
  try {
    return await withSql(db.url, (sql) =>
      sql.begin("isolation level repeatable read read only", async (tx) => {
        const [snap] = await tx<{ id: string }[]>`select pg_export_snapshot() as id`;
        const counts = await countTables(tx);
        const fd = openSync(partial, "wx", 0o600);
        try {
          const r = await run(
            "docker",
            ["compose", "-f", COMPOSE_FILE, "exec", "-T", "-e", `SNAP=${snap!.id}`, "-e", `DB=${db.dbName}`, db.container, "sh", "-c", 'pg_dump --format=custom --snapshot="$SNAP" -U "$POSTGRES_USER" -d "$DB"'],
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
export function inNetworkUrl(hostUrl: string): string {
  const u = new URL(hostUrl);
  u.hostname = "db-test";
  u.port = "5432";
  return u.toString();
}

export const testingDbUrlInNetwork = (dbName: string): string => inNetworkUrl(testingDbUrl(dbName));

// Ownership of a rehearsal database, recorded two ways:
// 1. its run holds a session advisory lock keyed by the name, on the testing server's own database, for as long as the
//    copy exists. Postgres releases it when that session ends, crash included;
// 2. the owner (pid, host) is stored in COMMENT ON DATABASE in CLK-1's DbOwner format (scripts/lib/db.ts), the same
//    record the ci/preview sweeper reads.
// The sweep keeps a copy while either says its owner is alive.
const ownerKey = (sql: postgres.Sql, name: string) => sql`hashtextextended(${`hourglass-rehearsal:${name}`}, 0)`;

/** Whether the sweep may drop a rehearsal copy: only when its ownership lock is free and no live owner is recorded. */
export function rehearsalSweepDecision(c: { lockFree: boolean; owner: DbOwner | null }, alive: (o: DbOwner) => boolean): "drop" | string {
  if (!c.lockFree) return "ownership lock held by a live run";
  if (c.owner && c.owner.host !== HOST) return `owner on another host (${c.owner.host})`;
  if (c.owner && alive(c.owner)) return `owner pid ${c.owner.pid} alive`;
  return "drop";
}

/** Drops a copy and the login made for it (createRunRole), whose grants go with the copy. */
async function dropCopy(sql: postgres.Sql, name: string): Promise<void> {
  await sql.unsafe(`drop database if exists "${name}" with (force)`);
  await sql.unsafe(`drop role if exists "${runRoleOf(name)}"`);
}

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
      await dropCopy(owner, dbName);
    } finally {
      await owner.end();
    }
  };
  const unregister = registerCleanup(drop);
  try {
    await owner.unsafe(`create database "${dbName}"`);
    const record: DbOwner = { owner: "hourglass-throwaway", pid: process.pid, host: HOST, createdAt: new Date().toISOString() };
    await owner.unsafe(`comment on database "${dbName}" is '${JSON.stringify(record).replace(/'/g, "''")}'`);
  } catch (err) {
    await drop();
    throw err;
  }
  return { name: dbName, url: testingDbUrl(dbName), drop };
}

/**
 * Drops rehearsal databases that no live run owns (rehearsalSweepDecision), with their logins, and returns them. Copies owned by a live
 * run are left alone and listed in `live`.
 */
export async function sweepRehearsalDbs(alive: (o: DbOwner) => boolean = (o) => pidAlive(o.pid)): Promise<{ dropped: string[]; live: string[] }> {
  return withSql(envUrl("testing"), async (sql) => {
    const rows = await sql<{ datname: string; comment: string | null }[]>`
      select datname, shobj_description(oid, 'pg_database') as comment from pg_database where datname like 'rehearsal\\_%'`;
    const dropped: string[] = [];
    const live: string[] = [];
    for (const { datname: name, comment } of rows.filter((r) => REHEARSAL_NAME.test(r.datname))) {
      const [got] = await sql<{ ok: boolean }[]>`select pg_try_advisory_lock(${ownerKey(sql, name)}) as ok`;
      const decision = rehearsalSweepDecision({ lockFree: got?.ok === true, owner: parseOwner(comment) }, alive);
      if (decision !== "drop") {
        live.push(name);
        if (got?.ok) await sql`select pg_advisory_unlock(${ownerKey(sql, name)})`;
        continue;
      }
      try {
        await dropCopy(sql, name);
        dropped.push(name);
      } finally {
        await sql`select pg_advisory_unlock(${ownerKey(sql, name)})`;
      }
    }
    return { dropped, live };
  });
}

export async function migrationState(url: string, migrationsFolder: string): Promise<{ recorded: number; inJournal: number }> {
  const journal = JSON.parse(readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8")) as { entries: unknown[] };
  const { recorded } = await databaseFacts(url);
  return { recorded, inJournal: journal.entries.length };
}

/** How many user tables a database has and how many migrations it records. From pg_class: information_schema hides tables this role can't use. */
export const databaseFacts = (url: string): Promise<{ tables: number; recorded: number }> =>
  withSql(url, (db) =>
    db.begin("read only", async (sql) => {
      const [t] = await sql<{ n: number; recorded: string | null }[]>`
        select count(*)::int as n, to_regclass('drizzle.__drizzle_migrations')::text as recorded
        from pg_class c join pg_namespace s on s.oid = c.relnamespace
        where c.relkind in ('r', 'p', 'm', 'f') and s.nspname <> 'information_schema' and s.nspname !~ '^pg_'`;
      const [row] = t?.recorded ? await sql<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations` : [];
      return { tables: t!.n, recorded: row?.n ?? 0 };
    }),
  );

/** Migrates a rehearsal copy twice; `again` is what the second run applied and must be 0. The new image's login is made after it, by the rehearsal. */
export async function migrateRehearsalCopy(url: string, migrationsFolder: string, log: ApplyOptions): Promise<{ applied: number; again: number }> {
  const { applied } = await runMigrations(url, { migrationsFolder, ...log });
  const { applied: again } = await runMigrations(url, { migrationsFolder });
  return { applied, again };
}

/** One fingerprint per table in `public`: an md5 over every row, so any change to any row shows. */
async function tableFingerprints(sql: Sql): Promise<Record<string, string>> {
  const tables = await sql<{ t: string }[]>`select tablename as t from pg_tables where schemaname = 'public' order by 1`;
  const out: Record<string, string> = {};
  for (const { t } of tables) {
    const [row] = await sql.unsafe<{ h: string }[]>(`select md5(coalesce(string_agg(x::text, ',' order by x::text), '')) as h from "${t.replace(/"/g, '""')}" x`);
    out[t] = row?.h ?? "";
  }
  return out;
}

const ROLLBACK = Symbol("rollback");

/**
 * Backfills must be idempotent: each `-- backfill:` migration in `migrations` (already applied to `url`) runs once
 * more inside a transaction that is always rolled back, and any table whose rows change is a problem.
 */
export async function backfillRerunProblems(url: string, migrations: { tag: string; sql: string }[]): Promise<string[]> {
  const backfills = migrations.filter((m) => parseHeader(m.sql).kind === "backfill");
  if (!backfills.length) return [];
  return withSql(url, async (db) => {
    const problems: string[] = [];
    for (const m of backfills) {
      await db
        .begin(async (tx) => {
          const before = await tableFingerprints(tx);
          for (const chunk of m.sql.split("--> statement-breakpoint")) if (chunk.trim()) await tx.unsafe(chunk);
          const after = await tableFingerprints(tx);
          const changed = Object.keys(after).filter((t) => after[t] !== before[t]);
          if (changed.length) problems.push(`backfill ${m.tag} is not idempotent: running it again changed ${changed.join(", ")}`);
          throw ROLLBACK;
        })
        .catch((err) => {
          if (err !== ROLLBACK) throw err;
        });
    }
    return problems;
  });
}

/** The journal entries `url` hasn't recorded yet, with their SQL, in the order drizzle applies them. */
export async function pendingMigrations(url: string, migrationsFolder: string): Promise<{ tag: string; sql: string }[]> {
  const journal = JSON.parse(readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8")) as { entries: { tag: string }[] };
  const { recorded } = await migrationState(url, migrationsFolder);
  return journal.entries.slice(recorded).map((e) => ({ tag: e.tag, sql: readFileSync(join(migrationsFolder, `${e.tag}.sql`), "utf8") }));
}
