// Database helpers for scripts and tests: locked migrations and throwaway databases on the testing server.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { registerCleanup } from "./cleanup";
import { PROJECT_ROOT, readEnvFile } from "./env";
import { HOST, pidAlive } from "./proc";

export const MIGRATIONS_DIR = join(PROJECT_ROOT, "drizzle");

/** Fixed advisory-lock key for migrations ("hrglsmig" as ASCII). Every migrator on a database takes this lock. */
export const MIGRATION_LOCK_KEY = "7526191642780199271"; // bigint 0x6872676c736d6967

async function appliedCount(sql: postgres.Sql): Promise<number> {
  const [exists] = await sql<{ t: string | null }[]>`select to_regclass('drizzle.__drizzle_migrations')::text as t`;
  if (!exists?.t) return 0;
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`;
  return row?.n ?? 0;
}

/**
 * Applies every pending migration in drizzle/ to the database at `url`, holding a session-level Postgres advisory
 * lock for the whole run. Concurrent migrators on the same database serialize; the later ones find nothing pending.
 * Returns how many migrations this call applied.
 */
export async function runMigrations(
  url: string,
  opts: { onLockWait?: () => void; migrationsFolder?: string } = {},
): Promise<{ applied: number }> {
  // max: 1 pins every statement (lock, migrate transaction, unlock) to one session, which owns the advisory lock.
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const [got] = await sql<{ ok: boolean }[]>`select pg_try_advisory_lock(${MIGRATION_LOCK_KEY}::bigint) as ok`;
    if (!got?.ok) {
      opts.onLockWait?.();
      await sql`select pg_advisory_lock(${MIGRATION_LOCK_KEY}::bigint)`;
    }
    try {
      const before = await appliedCount(sql);
      // The deploy pipeline passes the drizzle/ folder of the exact commit it deploys.
      await migrate(drizzle(sql), { migrationsFolder: opts.migrationsFolder ?? MIGRATIONS_DIR });
      return { applied: (await appliedCount(sql)) - before };
    } finally {
      await sql`select pg_advisory_unlock(${MIGRATION_LOCK_KEY}::bigint)`;
    }
  } finally {
    await sql.end();
  }
}

export type ThrowawayKind = "ci" | "preview";
export type ThrowawayDb = { name: string; url: string; drop: () => Promise<void> };

/** `ci_<epoch ms>_<hex>` / `preview_<epoch ms>_<hex>`. The timestamp lets the sweeper age out orphans. */
export const THROWAWAY_NAME = /^(ci|preview)_(\d{13})_[0-9a-f]{6}$/;

function testingAdminUrl(): string {
  const url = readEnvFile("testing").DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL missing from .env.testing");
  return url;
}

async function withAdmin<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(testingAdminUrl(), { max: 1, onnotice: () => {} });
  try {
    return await fn(sql);
  } finally {
    await sql.end();
  }
}

/**
 * Creates a fresh, empty database on the testing server (54322) with a unique name, so parallel runs never share one.
 * It is dropped by `drop()`, or on SIGINT/SIGTERM; anything left behind by a crash is removed by `sweepOrphanDbs`.
 */
export async function createThrowawayDb(kind: ThrowawayKind): Promise<ThrowawayDb> {
  const name = `${kind}_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const owner: DbOwner = { owner: "hourglass-throwaway", pid: process.pid, host: HOST, createdAt: new Date().toISOString() };
  await withAdmin(async (sql) => {
    await sql.unsafe(`create database "${name}"`);
    // The sweeper keeps a DB while this process is alive, however old it gets (long-running previews).
    await sql.unsafe(`comment on database "${name}" is '${JSON.stringify(owner).replace(/'/g, "''")}'`);
  });
  const u = new URL(testingAdminUrl());
  u.pathname = `/${name}`;
  // Memoized, and unregistered only once the DROP has finished: a signal-time cleanup and a `finally` may both call
  // drop(), and the signal handler must wait for an in-flight drop rather than exit underneath it.
  let dropping: Promise<void> | undefined;
  const drop = () => {
    dropping ??= withAdmin((sql) => sql.unsafe(`drop database if exists "${name}" with (force)`)).then(() => unregister());
    return dropping;
  };
  const unregister = registerCleanup(drop);
  return { name, url: u.toString(), drop };
}

/** A throwaway database with all migrations applied. */
export async function createMigratedThrowawayDb(kind: ThrowawayKind): Promise<ThrowawayDb> {
  const db = await createThrowawayDb(kind);
  try {
    await runMigrations(db.url);
  } catch (err) {
    await db.drop();
    throw err;
  }
  return db;
}

/** Who created a throwaway database. Stored as JSON in `COMMENT ON DATABASE`, read back by the sweeper. */
export type DbOwner = { owner: "hourglass-throwaway"; pid: number; host: string; createdAt: string };

export function parseOwner(comment: string | null): DbOwner | null {
  if (!comment) return null;
  try {
    const o = JSON.parse(comment) as Partial<DbOwner>;
    return o.owner === "hourglass-throwaway" && typeof o.pid === "number" && typeof o.host === "string" ? (o as DbOwner) : null;
  } catch {
    return null;
  }
}

export type SweepCandidate = { name: string; owner: DbOwner | null; connections: number };
export type SweepPolicy = { now: number; maxAgeMs: number; unownedMaxAgeMs: number; isOwnerAlive: (o: DbOwner) => boolean };

/**
 * Whether the sweeper may drop a database: "drop", or the reason to keep it. Pure, for testing.
 * Kept: anything not named like a throwaway DB, anything younger than maxAgeMs, anything with an open connection,
 * anything whose owner process is still alive (or runs on another host, where we can't tell). A DB with no owner
 * record (made before owners were recorded) is kept until unownedMaxAgeMs.
 */
export function sweepDecision(c: SweepCandidate, p: SweepPolicy): "drop" | string {
  const m = THROWAWAY_NAME.exec(c.name);
  if (!m) return "not a throwaway name";
  const age = p.now - Number(m[2]);
  if (age <= p.maxAgeMs) return "young";
  if (c.connections > 0) return `in use (${c.connections} connection(s))`;
  if (c.owner) {
    if (c.owner.host !== HOST) return `owner on another host (${c.owner.host})`;
    if (p.isOwnerAlive(c.owner)) return `owner pid ${c.owner.pid} alive`;
    return "drop";
  }
  return age > p.unownedMaxAgeMs ? "drop" : "no owner record, kept until the unowned cutoff";
}

export type SweepResult = { dropped: string[]; kept: { name: string; reason: string }[] };

/**
 * Drops orphaned `ci_*` / `preview_*` databases on the testing server (see sweepDecision). A victim is first closed to
 * new connections, re-checked for connections, and only then dropped. Without FORCE, a session that slipped in makes
 * the DROP fail instead of being killed.
 */
export async function sweepOrphanDbs(opts: Partial<SweepPolicy> & { only?: readonly string[] } = {}): Promise<SweepResult> {
  const policy: SweepPolicy = {
    now: opts.now ?? Date.now(),
    maxAgeMs: opts.maxAgeMs ?? 2 * 60 * 60 * 1000,
    unownedMaxAgeMs: opts.unownedMaxAgeMs ?? 24 * 60 * 60 * 1000,
    isOwnerAlive: opts.isOwnerAlive ?? ((o) => pidAlive(o.pid)),
  };
  return withAdmin(async (sql) => {
    const rows = await sql<{ datname: string; comment: string | null; connections: number }[]>`
      select d.datname, shobj_description(d.oid, 'pg_database') as comment,
             (select count(*)::int from pg_stat_activity a where a.datname = d.datname) as connections
      from pg_database d where d.datname ~ '^(ci|preview)_'`;
    const result: SweepResult = { dropped: [], kept: [] };
    for (const r of rows) {
      if (opts.only && !opts.only.includes(r.datname)) continue;
      const decision = sweepDecision({ name: r.datname, owner: parseOwner(r.comment), connections: r.connections }, policy);
      if (decision !== "drop") {
        result.kept.push({ name: r.datname, reason: decision });
        continue;
      }
      const ident = `"${r.datname}"`;
      await sql.unsafe(`alter database ${ident} with allow_connections false`);
      const [again] = await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where datname = ${r.datname}`;
      try {
        if ((again?.n ?? 0) > 0) throw new Error(`${again?.n} connection(s) appeared`);
        await sql.unsafe(`drop database ${ident}`);
        result.dropped.push(r.datname);
      } catch (err) {
        await sql.unsafe(`alter database ${ident} with allow_connections true`).catch(() => {});
        result.kept.push({ name: r.datname, reason: `drop aborted: ${err instanceof Error ? err.message : String(err)}` });
      }
    }
    return result;
  });
}
