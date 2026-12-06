// Database helpers for scripts and tests: locked migrations and throwaway databases on the testing server.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { PROJECT_ROOT, readEnvFile } from "./env";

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
export async function runMigrations(url: string, opts: { onLockWait?: () => void } = {}): Promise<{ applied: number }> {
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
      await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS_DIR });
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

const liveDrops = new Set<() => Promise<void>>();
let signalHandlersInstalled = false;

/** On SIGINT/SIGTERM, drop every throwaway database this process created, then exit. */
function installSignalHandlers() {
  if (signalHandlersInstalled) return;
  signalHandlersInstalled = true;
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(sig, () => {
      void Promise.allSettled([...liveDrops].map((d) => d())).finally(() => process.exit(sig === "SIGINT" ? 130 : 143));
    });
  }
}

/**
 * Creates a fresh, empty database on the testing server (54322) with a unique name, so parallel runs never share one.
 * It is dropped by `drop()`, or on SIGINT/SIGTERM; anything left behind by a crash is removed by `sweepOrphanDbs`.
 */
export async function createThrowawayDb(kind: ThrowawayKind): Promise<ThrowawayDb> {
  const name = `${kind}_${Date.now()}_${randomBytes(3).toString("hex")}`;
  await withAdmin((sql) => sql.unsafe(`create database "${name}"`));
  const u = new URL(testingAdminUrl());
  u.pathname = `/${name}`;
  let dropped = false;
  const drop = async () => {
    if (dropped) return;
    dropped = true;
    liveDrops.delete(drop);
    await withAdmin((sql) => sql.unsafe(`drop database if exists "${name}" with (force)`));
  };
  liveDrops.add(drop);
  installSignalHandlers();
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

/** Throwaway database names older than `maxAgeMs`, judged by the timestamp in the name. Pure, for testing. */
export function orphanedNames(names: readonly string[], now: number, maxAgeMs: number): string[] {
  return names.filter((n) => {
    const m = THROWAWAY_NAME.exec(n);
    return m !== null && now - Number(m[2]) > maxAgeMs;
  });
}

/** Drops `ci_*` / `preview_*` databases on the testing server older than `maxAgeMs` (default 2 h). */
export async function sweepOrphanDbs(maxAgeMs = 2 * 60 * 60 * 1000): Promise<string[]> {
  return withAdmin(async (sql) => {
    const rows = await sql<{ datname: string }[]>`select datname from pg_database where datname ~ '^(ci|preview)_'`;
    const victims = orphanedNames(
      rows.map((r) => r.datname),
      Date.now(),
      maxAgeMs,
    );
    for (const name of victims) await sql.unsafe(`drop database if exists "${name}" with (force)`);
    return victims;
  });
}
