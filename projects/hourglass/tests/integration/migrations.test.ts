import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { join } from "node:path";
import postgres from "postgres";
import { afterEach, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, MIGRATION_LOCK_KEY, type ThrowawayDb, createThrowawayDb, runMigrations } from "../../scripts/lib/db";
import { FROZEN_MIGRATIONS, FROZEN_TAGS, beforeFirstConcurrently, fixtureFolder } from "./helpers/migration-fixture";

// Only the advisory-lock tests run the real drizzle/: they prove the committed folder applies under concurrency.
const journal = JSON.parse(readFileSync(join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8")) as { entries: unknown[] };
const committed = journal.entries.length;
const frozen = FROZEN_TAGS.length;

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

const ADD_COLUMN = "ALTER TABLE app_meta ADD COLUMN x integer;";

/** Polls Postgres for a state instead of sleeping for a guessed time: slow hosts only make the poll longer. */
async function until(check: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 6_000; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`gave up waiting until ${what}`);
}

const holdsAppMeta = async (holder: postgres.Sql) =>
  ((await holder<{ n: number }[]>`select count(*)::int as n from pg_locks where relation = 'app_meta'::regclass and pid = pg_backend_pid() and granted`)[0]?.n ?? 0) > 0;

const ddlQueued = async (admin: postgres.Sql) =>
  ((await admin<{ n: number }[]>`select count(*)::int as n from pg_locks where relation = 'app_meta'::regclass and not granted and mode = 'AccessExclusiveLock'`)[0]?.n ?? 0) > 0;

describe("lock_timeout", () => {
  it("fails fast when a transaction holds a lock the migration needs, and changes nothing", async () => {
    db = await createThrowawayDb("ci");
    await runMigrations(db.url, { migrationsFolder: FROZEN_MIGRATIONS });
    const fixture = fixtureFolder([{ name: "add_x", sql: ADD_COLUMN }]);
    const holder = postgres(db.url, { max: 1, onnotice: () => {} });
    try {
      await holder`begin`;
      await holder`select 1 from app_meta`;
      const started = Date.now();
      const outcome = await runMigrations(db.url, { migrationsFolder: fixture.dir, timeouts: { lockTimeoutMs: 500, attempts: 1 } }).then(
        () => ({ error: null as unknown }),
        (error: unknown) => ({ error }),
      );
      console.log(`migration behind a held ACCESS SHARE lock: ${(outcome.error as { code?: string } | null)?.code} after ${Date.now() - started} ms`);
      expect(await holdsAppMeta(holder), "the migration gave up on its own, while the holder still held its lock").toBe(true);
      await holder`rollback`;
      expect((outcome.error as { code?: string } | null)?.code).toBe("55P03");
    } finally {
      await holder.end();
      fixture.remove();
    }
    const check = postgres(db.url, { max: 1, onnotice: () => {} });
    try {
      const [col] = await check<{ n: number }[]>`select count(*)::int as n from information_schema.columns where table_name = 'app_meta' and column_name = 'x'`;
      expect(col?.n).toBe(0);
    } finally {
      await check.end();
    }
    expect(await appliedRows(db.url)).toBe(frozen);
  });

  it("a writer queued behind the waiting migration gets through as soon as the migration gives up", async () => {
    db = await createThrowawayDb("ci");
    await runMigrations(db.url, { migrationsFolder: FROZEN_MIGRATIONS });
    const fixture = fixtureFolder([{ name: "add_x", sql: ADD_COLUMN }]);
    const holder = postgres(db.url, { max: 1, onnotice: () => {} });
    const writer = postgres(db.url, { max: 1, onnotice: () => {} });
    try {
      await holder`begin`;
      await holder`select 1 from app_meta`;
      const migration = runMigrations(db.url, { migrationsFolder: fixture.dir, timeouts: { lockTimeoutMs: 500, attempts: 1 } }).catch((e: unknown) => e);
      await until(() => ddlQueued(writer), "the migration's DDL is queued behind the holder");
      const started = Date.now();
      await writer.unsafe("set lock_timeout = '3s'");
      await writer`insert into app_meta (key, value) values ('queued', 'writer')`;
      console.log(`writer behind the queued DDL waited ${Date.now() - started} ms (migration lock_timeout 500 ms)`);
      expect(await holdsAppMeta(holder), "the writer got through while the holder still held its lock").toBe(true);
      expect(((await migration) as { code?: string }).code).toBe("55P03");
      await holder`rollback`;
    } finally {
      await Promise.all([holder.end(), writer.end()]);
      fixture.remove();
    }
  });

  it("retries a lock timeout, so a deploy that meets a short-lived lock still succeeds", async () => {
    db = await createThrowawayDb("ci");
    await runMigrations(db.url, { migrationsFolder: FROZEN_MIGRATIONS });
    const fixture = fixtureFolder([{ name: "add_x", sql: ADD_COLUMN }]);
    const holder = postgres(db.url, { max: 1, onnotice: () => {} });
    try {
      await holder`begin`;
      await holder`select 1 from app_meta`;
      const retries: number[] = [];
      const result = await runMigrations(db.url, {
        migrationsFolder: fixture.dir,
        timeouts: { lockTimeoutMs: 500, attempts: 3, backoffMs: [10, 10] },
        onRetry: async (_tag, attempt) => {
          retries.push(attempt);
          await holder`commit`;
        },
      });
      expect(retries).toEqual([1]);
      expect(result.migrations[0]?.attempts).toBe(2);
      expect(await appliedRows(db.url)).toBe(frozen + 1);
    } finally {
      await holder.end();
      fixture.remove();
    }
  });

  it("gives up with the migration's tag in the message after the last attempt", async () => {
    db = await createThrowawayDb("ci");
    await runMigrations(db.url, { migrationsFolder: FROZEN_MIGRATIONS });
    const fixture = fixtureFolder([{ name: "add_x", sql: ADD_COLUMN }]);
    const holder = postgres(db.url, { max: 1, onnotice: () => {} });
    try {
      await holder`begin`;
      await holder`select 1 from app_meta`;
      await expect(
        runMigrations(db.url, { migrationsFolder: fixture.dir, timeouts: { lockTimeoutMs: 200, attempts: 2, backoffMs: [100] } }),
      ).rejects.toThrow(new RegExp(`^${fixture.tag("add_x")}: `));
    } finally {
      await holder.end();
      fixture.remove();
    }
  });
});

describe("compatibility with Drizzle's migrator", () => {
  it("continues a database Drizzle migrated, past a concurrently migration, with the hash and created_at Drizzle writes", async () => {
    db = await createThrowawayDb("ci");
    const sql = postgres(db.url, { max: 1, onnotice: () => {} });
    const fixture = fixtureFolder([
      { name: "widgets_ws_idx", sql: "-- concurrently: CLK-70\nCREATE INDEX CONCURRENTLY IF NOT EXISTS widgets_ws_idx ON widgets (ws);" },
      { name: "add_x", sql: ADD_COLUMN },
    ]);
    const drizzleStart = beforeFirstConcurrently(fixture.dir);
    try {
      expect(drizzleStart.tags).toEqual([...FROZEN_TAGS]);
      await migrate(drizzle(sql), { migrationsFolder: drizzleStart.dir });
      expect(await appliedRows(db.url)).toBe(frozen);
      const first = await runMigrations(db.url, { migrationsFolder: fixture.dir });
      expect(first.migrations.map((m) => [m.tag, m.kind])).toEqual([
        [fixture.tag("widgets_ws_idx"), "concurrently"],
        [fixture.tag("add_x"), "transactional"],
      ]);
      const files = readMigrationFiles({ migrationsFolder: fixture.dir });
      const expected = ["widgets_ws_idx", "add_x"].map((name) => files[fixture.tags.indexOf(fixture.tag(name))]!);
      const rows = await sql<{ hash: string; created_at: string }[]>`select hash, created_at from drizzle.__drizzle_migrations order by id desc limit 2`;
      expect(rows.reverse()).toEqual(expected.map((f) => ({ hash: f.hash, created_at: String(f.folderMillis) })));
      expect((await runMigrations(db.url, { migrationsFolder: fixture.dir })).applied).toBe(0);
      expect(await appliedRows(db.url)).toBe(frozen + 2);
    } finally {
      await sql.end();
      fixture.remove();
      drizzleStart.remove();
    }
  });
});

describe("migrations under the advisory lock", () => {
  it("two concurrent migrators on one fresh database serialize: one applies everything, the other finds nothing pending", async () => {
    db = await createThrowawayDb("ci");
    const results = await Promise.all([runMigrations(db.url), runMigrations(db.url)]);
    const applied = results.map((r) => r.applied).sort((a, b) => a - b);
    console.log(`concurrent migrators on ${db.name}: applied = [${applied.join(", ")}], committed migrations = ${committed}`);
    expect(applied).toEqual([0, committed]);
    expect(await appliedRows(db.url)).toBe(committed);
  });

  it("a migrator waits for another session's migration lock for longer than its lock_timeout, then finishes", async () => {
    db = await createThrowawayDb("ci");
    const holder = postgres(db.url, { max: 1, onnotice: () => {} });
    try {
      await holder`select pg_advisory_lock(${MIGRATION_LOCK_KEY}::bigint)`;
      const lockTimeoutMs = 100;
      let done = false;
      let waiting!: () => void;
      const waited = new Promise<void>((r) => (waiting = r));
      const run = runMigrations(db.url, { onLockWait: waiting, timeouts: { lockTimeoutMs } }).then((r) => {
        done = true;
        return r;
      });
      await expect(waited).resolves.toBeUndefined();
      await new Promise((r) => setTimeout(r, 6 * lockTimeoutMs));
      expect(done).toBe(false);
      await holder`select pg_advisory_unlock(${MIGRATION_LOCK_KEY}::bigint)`;
      expect((await run).applied).toBe(committed);
    } finally {
      await holder.end();
    }
  });
});
