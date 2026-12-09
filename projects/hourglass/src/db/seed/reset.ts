// Generic reset: empties every application table so a seed starts from nothing.
import { sql } from "drizzle-orm";
import type { Db } from "@/server/workspaces";

/** Tables that describe the database itself, not the application's data. */
const KEEP = ["app_meta"];

/** Truncates every table in the `public` schema except `KEEP` (migration bookkeeping lives in another schema). Returns the names. */
export async function truncateAppTables(db: Db): Promise<string[]> {
  const rows = await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public' order by tablename`);
  const tables = rows.map((r) => r.tablename).filter((t) => !KEEP.includes(t));
  if (tables.length === 0) return [];
  await db.execute(sql`truncate table ${sql.join(tables.map((t) => sql.identifier(t)), sql`, `)} restart identity cascade`);
  return tables;
}

/** Fixed advisory-lock key for seeds ("hrglseed" as ASCII). Another migrator or seed on the same database waits its turn. */
const SEED_LOCK_KEY = "7526191642779673956";

/** Runs `fn` holding a session advisory lock on its own connection, so two seeds on one database never interleave. */
export async function withSeedLock<T>(db: Db, fn: () => Promise<T>): Promise<T> {
  const held = await db.$client.reserve();
  try {
    await held`select pg_advisory_lock(${SEED_LOCK_KEY}::bigint)`;
    try {
      return await fn();
    } finally {
      await held`select pg_advisory_unlock(${SEED_LOCK_KEY}::bigint)`;
    }
  } finally {
    held.release();
  }
}
