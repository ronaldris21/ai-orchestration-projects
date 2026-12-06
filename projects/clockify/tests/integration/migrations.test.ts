import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { afterEach, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, MIGRATION_LOCK_KEY, type ThrowawayDb, createThrowawayDb, runMigrations } from "../../scripts/lib/db";

const journal = JSON.parse(readFileSync(join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8")) as { entries: unknown[] };
const committed = journal.entries.length;

let db: ThrowawayDb | undefined;
afterEach(async () => {
  await db?.drop();
  db = undefined;
});

async function appliedRows(url: string): Promise<number> {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const [row] = await sql<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`;
    return row?.n ?? -1;
  } finally {
    await sql.end();
  }
}

describe("migrations under the advisory lock", () => {
  it("two concurrent migrators on one fresh database serialize: one applies everything, the other finds nothing pending", async () => {
    db = await createThrowawayDb("ci");
    const results = await Promise.all([runMigrations(db.url), runMigrations(db.url)]);
    const applied = results.map((r) => r.applied).sort((a, b) => a - b);
    console.log(`concurrent migrators on ${db.name}: applied = [${applied.join(", ")}], committed migrations = ${committed}`);
    expect(applied).toEqual([0, committed]);
    expect(await appliedRows(db.url)).toBe(committed);
  });

  it("a migrator waits while another session holds the migration lock, then finishes", async () => {
    db = await createThrowawayDb("ci");
    const holder = postgres(db.url, { max: 1, onnotice: () => {} });
    try {
      await holder`select pg_advisory_lock(${MIGRATION_LOCK_KEY}::bigint)`;
      let waited = false;
      let done = false;
      const run = runMigrations(db.url, { onLockWait: () => (waited = true) }).then((r) => {
        done = true;
        return r;
      });
      await new Promise((r) => setTimeout(r, 500));
      expect(waited).toBe(true);
      expect(done).toBe(false);
      await holder`select pg_advisory_unlock(${MIGRATION_LOCK_KEY}::bigint)`;
      expect((await run).applied).toBe(committed);
    } finally {
      await holder.end();
    }
  });
});
