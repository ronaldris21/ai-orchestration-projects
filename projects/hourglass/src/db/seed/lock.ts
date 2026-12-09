// A database-wide advisory lock for seeds, so two of them on one database never interleave.
import type { Db } from "@/server/workspaces";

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
