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

describe("a same-named leftover must be exactly the requested index (CLK-175)", () => {
  const leftover = (ddl: string) => admin.unsafe(ddl).simple();
  type Extra = { name: string; sql: string };
  const migrate = (...extras: Extra[]) => {
    fixture = fixtureFolder(extras);
    return runMigrations(db.url, { migrationsFolder: fixture.dir });
  };
  const refused = async (name: string, sql: string, message: RegExp) => {
    await expect(migrate({ name, sql })).rejects.toThrow(message);
    expect(await journalRows()).toBe(baseRows);
  };
  const accepted = async (...extras: Extra[]) => {
    expect((await migrate(...extras)).applied).toBe(extras.length);
    expect(await journalRows()).toBe(baseRows + extras.length);
  };

  it.each([
    ["extra key columns", "t (ws, id, v)", /already exists and does not match: .*key columns/],
    ["the same columns in another order", "t (id, ws)", /already exists and does not match: .*key columns/],
    ["an INCLUDE column", "t (ws, id) include (v)", /already exists and does not match: .*INCLUDE columns/],
    ["NULLS NOT DISTINCT", "t (ws, id) nulls not distinct", /already exists and does not match: .*NULLS NOT DISTINCT/],
    ["a descending key", "t (ws desc, id)", /already exists and does not match: .*sort order/],
  ])("refuses a unique leftover with %s for a unique (ws, id) request, and records nothing", async (_what, keys, message) => {
    await leftover(`CREATE UNIQUE INDEX CONCURRENTLY t_ws_id_key ON ${keys}`);
    await refused("t_ws_id_key", UNIQUE_CIC("t_ws_id_key", "t (ws, id)"), message);
  });

  it("refuses a non-unique leftover for a unique request, whatever its columns", async () => {
    await leftover("CREATE INDEX CONCURRENTLY t_ws_id_key ON t (v)");
    await refused("t_ws_id_key", UNIQUE_CIC("t_ws_id_key", "t (ws, id)"), /not unique/);
  });

  it.each([
    ["other key columns", "t (v)", /already exists and does not match: .*key columns/],
    ["the key columns reversed", "t (v, ws)", /already exists and does not match: .*key columns/],
    ["an extra key column", "t (ws, v, id)", /already exists and does not match: .*key columns/],
    ["a WHERE predicate", "t (ws, v) where v > 0", /already exists and does not match: .*WHERE predicate/],
    ["an INCLUDE column", "t (ws, v) include (id)", /already exists and does not match: .*INCLUDE columns/],
    ["a descending key", "t (ws desc, v)", /already exists and does not match: .*sort order/],
    ["another access method", "t using hash (ws)", /already exists and does not match: .*access method/],
  ])("refuses a non-unique leftover with %s for a non-unique (ws, v) request, and records nothing", async (_what, ddl, message) => {
    await leftover(`CREATE INDEX CONCURRENTLY t_ws_idx ON ${ddl}`);
    await refused("t_ws_idx", CIC("t_ws_idx"), message);
  });

  it("refuses a unique leftover for a non-unique request", async () => {
    await leftover("CREATE UNIQUE INDEX CONCURRENTLY t_ws_idx ON t (ws, v)");
    await refused("t_ws_idx", CIC("t_ws_idx"), /is unique/);
  });

  describe("no false refusal", () => {
    const MIX = "t (ws, (v + 1)) INCLUDE (id) WHERE v > 0";

    it("accepts a fresh build with expression, INCLUDE and WHERE", async () => {
      await accepted({ name: "t_mix_idx", sql: CIC("t_mix_idx", MIX) });
      expect((await indexState("t_mix_idx"))?.valid).toBe(true);
    });

    it("accepts the same index spelled differently by the leftover", async () => {
      await leftover("create index concurrently t_mix_idx on public.t using btree (ws asc, ((v+1))) include (id) where (v > 0)");
      await accepted({ name: "t_mix_idx", sql: CIC("t_mix_idx", MIX) });
    });

    it("accepts a statement qualified with public., fresh and as a leftover", async () => {
      await leftover("CREATE INDEX CONCURRENTLY t_q2_idx ON t (ws, v)");
      await accepted({ name: "t_q_idx", sql: CIC("t_q_idx", "public.t (ws, v)") }, { name: "t_q2_idx", sql: CIC("t_q2_idx", "public.t (ws, v)") });
    });

    it("accepts a hash leftover and a unique (ws, id) leftover spelled with USING btree", async () => {
      await leftover("CREATE INDEX CONCURRENTLY t_h_idx ON t USING hash (ws)");
      await leftover("CREATE UNIQUE INDEX CONCURRENTLY t_ws_id_key ON public.t USING btree (ws, id)");
      await accepted({ name: "t_h_idx", sql: CIC("t_h_idx", "t USING hash (ws)") }, { name: "t_ws_id_key", sql: UNIQUE_CIC("t_ws_id_key", "t (ws, id)") });
    });

    it("builds on a quoted non-ASCII table name (the splice works on UTF-8 byte offsets)", async () => {
      await admin`create table "Tëst" (id serial primary key, ws int)`;
      baseRows = await journalRows();
      await accepted({ name: "test_key", sql: UNIQUE_CIC('"tëst_key"', '"Tëst" (ws, id)') });
      expect(await indexState('"tëst_key"')).toMatchObject({ valid: true, unique: true });
    });

    it.each([
      ["fresh", null],
      ["as an exact leftover", "CREATE INDEX CONCURRENTLY session_user_idx ON session (user_id)"],
    ])("accepts an index on a table named like a keyword (session), %s", async (_what, ddl) => {
      await admin`create table session (id serial primary key, user_id int)`;
      if (ddl) await leftover(ddl);
      baseRows = await journalRows();
      await accepted({ name: "session_user_idx", sql: CIC("session_user_idx", "session (user_id)") });
    });

    it("accepts an exact leftover on a column with its own collation", async () => {
      await admin`create collation ci (provider = icu, locale = 'und-u-ks-level2', deterministic = false)`;
      await admin`create table tc (id text primary key, ws int, n text collate ci)`;
      await leftover("CREATE INDEX CONCURRENTLY tc_n_idx ON tc (ws, n)");
      baseRows = await journalRows();
      await accepted({ name: "tc_n_idx", sql: CIC("tc_n_idx", "tc (ws, n)") });
    });

    it("refuses a leftover with another collation on that column", async () => {
      await admin`create collation ci (provider = icu, locale = 'und-u-ks-level2', deterministic = false)`;
      await admin`create table tc (id text primary key, ws int, n text collate ci)`;
      await leftover('CREATE INDEX CONCURRENTLY tc_n_idx ON tc (ws, n COLLATE "C")');
      baseRows = await journalRows();
      await refused("tc_n_idx", CIC("tc_n_idx", "tc (ws, n)"), /already exists and does not match: .*collations/);
    });
  });

  it("refuses a non-unique index outside the public schema before building anything", async () => {
    await admin`create schema other`;
    await admin`create table other.t (id int primary key, ws int)`;
    baseRows = await journalRows();
    await refused("other_idx", CIC("other_idx", "other.t (ws)"), /public schema/);
    expect((await admin`select 1 from pg_indexes where indexname = 'other_idx'`).length).toBe(0);
  });

  it("leaves no temporary table and no lock_timeout on the session after the probe", async () => {
    fixture = fixtureFolder([{ name: "t_ws_idx", sql: CIC("t_ws_idx") }]);
    await applyPending(writer, fixture.dir);
    expect((await writer`select count(*)::int as n from pg_class where relnamespace = pg_my_temp_schema()`)[0]!.n).toBe(0);
    expect((await writer`show lock_timeout`)[0]!.lock_timeout).toBe("0");
  });

  it("waits for the table at most the lock timeout, then stops before any build", async () => {
    fixture = fixtureFolder([{ name: "t_ws_idx", sql: CIC("t_ws_idx") }]);
    await other`begin`;
    await other`lock table t in access exclusive mode`;
    await expect(runMigrations(db.url, { migrationsFolder: fixture.dir, timeouts: { concurrentLockTimeoutMs: 200, attempts: 1 } })).rejects.toMatchObject({ code: "55P03" });
    await other`rollback`;
    expect(await indexState("t_ws_idx")).toBeUndefined();
    expect(await journalRows()).toBe(baseRows);
  });

  describe("a migrator role that may not create temporary tables", () => {
    const role = `migrator_no_temp_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
    let limited: postgres.Sql | undefined;
    beforeEach(async () => {
      const [{ name }] = await admin<{ name: string }[]>`select current_database() as name`;
      await admin.unsafe(`revoke temp on database "${name}" from public`);
      await admin.unsafe(`create role ${role}`);
      await admin.unsafe(`grant create, connect on database "${name}" to ${role}`);
      await admin.unsafe(`grant all on schema public, drizzle to ${role}`);
      await admin.unsafe(`grant all on all tables in schema drizzle to ${role}`);
      await admin.unsafe(`grant all on all sequences in schema drizzle to ${role}`);
      await admin.unsafe(`alter table t owner to ${role}`);
      limited = postgres(db.url, quiet);
      await limited.unsafe(`set role ${role}`);
    });
    afterEach(async () => {
      await limited?.end();
      limited = undefined;
      if ((await admin`select 1 from pg_roles where rolname = ${role}`).length) {
        await admin.unsafe(`reassign owned by ${role} to current_user`);
        await admin.unsafe(`drop owned by ${role}`);
      }
      await admin.unsafe(`drop role if exists ${role}`);
    });

    it("fails with the migration's tag and the TEMP privilege to grant, builds nothing, and resets lock_timeout", async () => {
      fixture = fixtureFolder([{ name: "t_ws_idx", sql: CIC("t_ws_idx") }]);
      await expect(applyPending(limited!, fixture.dir)).rejects.toThrow(new RegExp(`^${fixture.tag("t_ws_idx")}: .*TEMP privilege on the database`));
      expect(await indexState("t_ws_idx")).toBeUndefined();
      expect(await journalRows()).toBe(baseRows);
      expect((await limited!`show lock_timeout`)[0]!.lock_timeout).toBe("0");
    });
  });
});
