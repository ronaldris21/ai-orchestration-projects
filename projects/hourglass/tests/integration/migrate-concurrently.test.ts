// CLK-70: the `-- concurrently:` migration kind builds an index outside the migrator's transaction while writes continue.
import postgres from "postgres";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ThrowawayDb, createThrowawayDb, runMigrations } from "../../scripts/lib/db";
import { applyPending } from "../../scripts/lib/migrate";
import { FROZEN_MIGRATIONS, type FixtureFolder, fixtureFolder } from "./helpers/migration-fixture";

const quiet = { max: 1, onnotice: () => {} } as const;
const CIC = (name: string, on = "t (ws, v)") => `-- concurrently: CLK-70\nCREATE INDEX CONCURRENTLY IF NOT EXISTS ${name} ON ${on};`;
const UNIQUE_CIC = (name: string, on: string) => `-- concurrently: CLK-132\nCREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ${name} ON ${on};`;

let db: ThrowawayDb;
let admin: postgres.Sql;
let writer: postgres.Sql;
let other: postgres.Sql;
let fixture: FixtureFolder | undefined;
let baseRows: number;

const journalRows = async () => (await admin<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`)[0]!.n;
const indexState = async (name: string) =>
  (await admin<{ valid: boolean; unique: boolean; def: string }[]>`
    select i.indisvalid as valid, i.indisunique as unique, pg_get_indexdef(i.indexrelid) as def from pg_index i where i.indexrelid = to_regclass(${name})`)[0];

beforeEach(async () => {
  db = await createThrowawayDb("ci");
  await runMigrations(db.url, { migrationsFolder: FROZEN_MIGRATIONS });
  admin = postgres(db.url, quiet);
  writer = postgres(db.url, quiet);
  other = postgres(db.url, quiet);
  await admin`create table t (id serial primary key, ws int, v int)`;
  await admin`insert into t (ws, v) select i % 50, i from generate_series(1, 50000) i`;
  baseRows = await journalRows();
});

afterEach(async () => {
  await Promise.all([admin.end(), writer.end(), other.end()]);
  fixture?.remove();
  fixture = undefined;
  await db.drop();
});

/** Resolves when the index build shows up in pg_stat_progress_create_index. */
async function buildStarted(): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const [row] = await admin<{ phase: string }[]>`select phase from pg_stat_progress_create_index limit 1`;
    if (row) return row.phase;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("the index build never started");
}

describe("the concurrently kind", () => {
  it("builds the index while writers keep writing, then records the migration", async () => {
    fixture = fixtureFolder([{ name: "t_ws_idx", sql: CIC("t_ws_idx") }]);
    await writer`begin`;
    await writer`insert into t (ws, v) values (1, 1)`;
    const migration = runMigrations(db.url, { migrationsFolder: fixture.dir, timeouts: { concurrentLockTimeoutMs: 20_000, attempts: 1 } });
    const phase = await buildStarted();
    const started = Date.now();
    await other.unsafe("set lock_timeout = '500ms'");
    for (let i = 0; i < 20; i++) await other`insert into t (ws, v) values (2, ${i})`;
    console.log(`build phase "${phase}"; 20 inserts during the build took ${Date.now() - started} ms, none blocked`);
    await writer`commit`;
    const result = await migration;
    expect(result.migrations).toMatchObject([{ tag: fixture.tag("t_ws_idx"), kind: "concurrently", attempts: 1 }]);
    expect(await indexState("t_ws_idx")).toMatchObject({ valid: true });
    expect(await journalRows()).toBe(baseRows + 1);
  });

  it("contrast: a plain CREATE INDEX on the same table makes writers queue until the lock times out", async () => {
    fixture = fixtureFolder([{ name: "t_plain_idx", sql: "CREATE INDEX t_plain_idx ON t (ws);" }]);
    await writer`begin`;
    await writer`insert into t (ws, v) values (1, 1)`;
    const migration = runMigrations(db.url, { migrationsFolder: fixture.dir, timeouts: { lockTimeoutMs: 3_000, attempts: 1 } }).catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 300));
    await other.unsafe("set lock_timeout = '500ms'");
    await expect(other`insert into t (ws, v) values (2, 2)`).rejects.toMatchObject({ code: "55P03" });
    await writer`rollback`;
    await migration;
  });

  it("drops and rebuilds an INVALID index a failed earlier build left behind", async () => {
    await admin`update t set v = 1`;
    await expect(admin.unsafe("CREATE UNIQUE INDEX CONCURRENTLY t_fix_idx ON t (v)").simple()).rejects.toMatchObject({ code: "23505" });
    expect(await indexState("t_fix_idx")).toMatchObject({ valid: false });
    fixture = fixtureFolder([{ name: "t_fix_idx", sql: CIC("t_fix_idx", "t (ws)") }]);
    await runMigrations(db.url, { migrationsFolder: fixture.dir });
    const state = await indexState("t_fix_idx");
    expect(state?.valid).toBe(true);
    expect(state?.def).toContain("(ws)");
  });

  it("records a migration whose build finished before a crash, without building twice", async () => {
    await admin.unsafe("CREATE INDEX CONCURRENTLY t_ws_idx ON t (ws, v)").simple();
    fixture = fixtureFolder([{ name: "t_ws_idx", sql: CIC("t_ws_idx") }]);
    expect((await runMigrations(db.url, { migrationsFolder: fixture.dir })).applied).toBe(1);
    expect(await journalRows()).toBe(baseRows + 1);
  });

  it("refuses a same-named index on another table, and records nothing", async () => {
    await admin`create table t2 (ws int, v int)`;
    await admin`create index t_ws_idx on t2 (ws, v)`;
    fixture = fixtureFolder([{ name: "t_ws_idx", sql: CIC("t_ws_idx") }]);
    await expect(runMigrations(db.url, { migrationsFolder: fixture.dir })).rejects.toThrow(/another table than t/);
    expect(await journalRows()).toBe(baseRows);
  });

  it("refuses at run time a header over anything but one CREATE INDEX CONCURRENTLY, even if CI missed it", async () => {
    fixture = fixtureFolder([{ name: "sneaky", sql: `-- concurrently: CLK-70\nALTER TABLE t ADD COLUMN w int;` }]);
    await expect(runMigrations(db.url, { migrationsFolder: fixture.dir })).rejects.toThrow(/exactly one CREATE INDEX CONCURRENTLY/);
    expect(await journalRows()).toBe(baseRows);
  });

  it("two migrators over a concurrently migration serialize: both resolve, exactly one applies it", async () => {
    fixture = fixtureFolder([
      { name: "u", sql: "CREATE TABLE u (id serial primary key, ws int);" },
      { name: "u_ws_idx", sql: CIC("u_ws_idx", "u (ws)") },
    ]);
    const outcomes = await Promise.allSettled([
      runMigrations(db.url, { migrationsFolder: fixture.dir }),
      runMigrations(db.url, { migrationsFolder: fixture.dir }),
    ]);
    console.log(outcomes.map((o) => (o.status === "fulfilled" ? `applied ${o.value.applied}` : `rejected ${(o.reason as { code?: string }).code} ${(o.reason as Error).message}`)).join(" | "));
    expect(outcomes.map((o) => o.status)).toEqual(["fulfilled", "fulfilled"]);
    const applied = outcomes.map((o) => (o.status === "fulfilled" ? o.value.applied : -1)).sort();
    expect(applied).toEqual([0, 2]);
    expect(await indexState("u_ws_idx")).toMatchObject({ valid: true });
    expect(await journalRows()).toBe(baseRows + 2);
  });

  it("leaves no lock_timeout behind on the session after a build that fails", async () => {
    await admin`create table t2 (ws int, v int)`;
    await admin`create index t_ws_idx on t2 (ws, v)`;
    fixture = fixtureFolder([{ name: "t_ws_idx", sql: CIC("t_ws_idx") }]);
    await expect(applyPending(writer, fixture.dir)).rejects.toThrow(/another table than t/);
    expect((await writer`show lock_timeout`)[0]!.lock_timeout).toBe("0");
  });
});

describe("a UNIQUE index over the primary key (CLK-132)", () => {
  it("builds while writers keep writing, is unique and valid, and the old app's duplicate writes still succeed", async () => {
    fixture = fixtureFolder([{ name: "t_ws_id_key", sql: UNIQUE_CIC("t_ws_id_key", "t (ws, id)") }]);
    await writer`begin`;
    await writer`insert into t (ws, v) values (1, 1)`;
    const migration = runMigrations(db.url, { migrationsFolder: fixture.dir, timeouts: { concurrentLockTimeoutMs: 20_000, attempts: 1 } });
    await buildStarted();
    await other.unsafe("set lock_timeout = '500ms'");
    for (let i = 0; i < 20; i++) await other`insert into t (ws, v) values (2, ${i})`;
    await writer`commit`;
    const result = await migration;
    expect(result.migrations).toMatchObject([{ tag: fixture.tag("t_ws_id_key"), kind: "concurrently", attempts: 1 }]);
    expect(await indexState("t_ws_id_key")).toMatchObject({ valid: true, unique: true });
    expect(await journalRows()).toBe(baseRows + 1);
    await expect(admin`insert into t (ws, v) values (7, 7), (7, 7)`).resolves.toBeDefined();
  });

  it("is refused at run time when its keys leave out the primary key, before anything is built", async () => {
    fixture = fixtureFolder([{ name: "t_v_key", sql: UNIQUE_CIC("t_v_key", "t (v)") }]);
    await expect(runMigrations(db.url, { migrationsFolder: fixture.dir })).rejects.toThrow(/primary key/);
    expect(await indexState("t_v_key")).toBeUndefined();
    expect(await journalRows()).toBe(baseRows);
  });

  it("is refused on a table without a primary key", async () => {
    await admin`create table nopk (ws int, v int)`;
    fixture = fixtureFolder([{ name: "nopk_key", sql: UNIQUE_CIC("nopk_key", "nopk (ws, v)") }]);
    await expect(runMigrations(db.url, { migrationsFolder: fixture.dir })).rejects.toThrow(/has no primary key/);
    expect(await indexState("nopk_key")).toBeUndefined();
    expect(await journalRows()).toBe(baseRows);
  });

  it("is refused on a table whose primary key is deferrable: a transaction may hold duplicate keys until commit", async () => {
    await admin`create table dpk (id int, ws int, constraint dpk_pk primary key (id) deferrable initially immediate)`;
    fixture = fixtureFolder([{ name: "dpk_key", sql: UNIQUE_CIC("dpk_key", "dpk (ws, id)") }]);
    await expect(runMigrations(db.url, { migrationsFolder: fixture.dir })).rejects.toThrow(/has no primary key/);
    expect(await indexState("dpk_key")).toBeUndefined();
  });

  it("is refused outside the public schema", async () => {
    await admin`create schema other`;
    await admin`create table other.t (id int primary key, ws int)`;
    fixture = fixtureFolder([{ name: "other_key", sql: UNIQUE_CIC("other_key", "other.t (ws, id)") }]);
    await expect(runMigrations(db.url, { migrationsFolder: fixture.dir })).rejects.toThrow(/public schema/);
    expect(await journalRows()).toBe(baseRows);
  });

  it("refuses a same-named leftover that is valid but not unique, and records nothing", async () => {
    await admin.unsafe("CREATE INDEX CONCURRENTLY t_ws_id_key ON t (ws, id)").simple();
    fixture = fixtureFolder([{ name: "t_ws_id_key", sql: UNIQUE_CIC("t_ws_id_key", "t (ws, id)") }]);
    await expect(runMigrations(db.url, { migrationsFolder: fixture.dir })).rejects.toThrow(/not unique/);
    expect(await journalRows()).toBe(baseRows);
  });

  it("refuses a same-named unique leftover that does not cover the primary key, and records nothing", async () => {
    await admin.unsafe("CREATE UNIQUE INDEX CONCURRENTLY t_ws_id_key ON t (v)").simple();
    fixture = fixtureFolder([{ name: "t_ws_id_key", sql: UNIQUE_CIC("t_ws_id_key", "t (ws, id)") }]);
    await expect(runMigrations(db.url, { migrationsFolder: fixture.dir })).rejects.toThrow(/must include primary key column\(s\) id/);
    expect(await journalRows()).toBe(baseRows);
  });

  describe("a leftover that only looks like the bare key columns", () => {
    beforeEach(async () => {
      await admin`create collation ci (provider = icu, locale = 'und-u-ks-level2', deterministic = false)`;
      await admin`create table tt (id text primary key, ws int)`;
      await admin`insert into tt (id, ws) select 'k' || i, i % 5 from generate_series(1, 20) i`;
      baseRows = await journalRows();
    });
    const migrate = () => {
      fixture = fixtureFolder([{ name: "tt_ws_id_key", sql: UNIQUE_CIC("tt_ws_id_key", "tt (ws, id)") }]);
      return runMigrations(db.url, { migrationsFolder: fixture.dir });
    };

    it.each([
      ["another collation", "tt (ws, id COLLATE ci)"],
      ["a non-default operator class", "tt (ws, id text_pattern_ops)"],
      ["an operator class that is another type's default (bpchar_ops ignores trailing spaces)", "tt (ws, id bpchar_ops)"],
    ])("refuses a leftover whose key column has %s, and records nothing", async (_what, keys) => {
      await admin.unsafe(`CREATE UNIQUE INDEX CONCURRENTLY tt_ws_id_key ON ${keys}`).simple();
      await expect(migrate()).rejects.toThrow(/already exists and does not match: .*must include primary key column\(s\) id/);
      expect(await journalRows()).toBe(baseRows);
    });

    it("accepts a leftover with the column's own collation and the default operator class", async () => {
      await admin.unsafe("CREATE UNIQUE INDEX CONCURRENTLY tt_ws_id_key ON tt (ws, id)").simple();
      expect((await migrate()).applied).toBe(1);
      expect(await journalRows()).toBe(baseRows + 1);
    });

    it("accepts a leftover on a varchar primary key", async () => {
      await admin`create table tv (id varchar primary key, ws int)`;
      await admin.unsafe("CREATE UNIQUE INDEX CONCURRENTLY tv_ws_id_key ON tv (ws, id)").simple();
      fixture = fixtureFolder([{ name: "tv_ws_id_key", sql: UNIQUE_CIC("tv_ws_id_key", "tv (ws, id)") }]);
      expect((await runMigrations(db.url, { migrationsFolder: fixture.dir })).applied).toBe(1);
    });

    it.each([
      ["another collation", "id collate ci"],
      ["a non-default operator class", "id text_pattern_ops"],
    ])("premise: Postgres will not make a primary key out of an index with %s", async (_what, key) => {
      await admin`create table tp (id text not null)`;
      await admin.unsafe(`create unique index tp_odd on tp (${key})`);
      await expect(admin`alter table tp add primary key using index tp_odd`).rejects.toThrow(/default sorting behavior/);
    });
  });

  it("records a migration whose unique build finished before a crash", async () => {
    await admin.unsafe("CREATE UNIQUE INDEX CONCURRENTLY t_ws_id_key ON t (ws, id)").simple();
    fixture = fixtureFolder([{ name: "t_ws_id_key", sql: UNIQUE_CIC("t_ws_id_key", "t (ws, id)") }]);
    expect((await runMigrations(db.url, { migrationsFolder: fixture.dir })).applied).toBe(1);
    expect(await journalRows()).toBe(baseRows + 1);
  });
});
