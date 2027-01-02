// CLK-85: the app's database role. Grants are checked against the migrated schema, denials with a real login as the run role.
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { eq, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import type { Context } from "@/server/context";
import { createWorkspace, resolveMembership } from "@/server/workspaces";
import { APP_GRANTS, APP_GRANT_LOCK_KEY, appGrantStatements, appLoginProblem, createRunRole, grantAppRole, probeAppRole } from "../../scripts/lib/app-role";
import { type ThrowawayDb, createThrowawayDb, migrateDatabase, runMigrations } from "../../scripts/lib/db";
import { createRehearsalDb } from "../../scripts/lib/deploy/database";
import { rehearsalDbName } from "../../scripts/lib/deploy/history";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));
const dbOverride = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db/client")>();
  return { ...actual, getDb: () => (dbOverride.db ?? actual.getDb()) as ReturnType<typeof actual.getDb> };
});
const secrets = vi.hoisted(() => [] as string[]);
vi.mock("../../scripts/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../scripts/lib/env")>();
  return { ...actual, registerSecret: (value: string) => (secrets.push(value), actual.registerSecret(value)) };
});
const te = await import("@/server/time-entries");
const { purgeExpiredTombstones } = await import("@/server/tombstone-purge");
const { createAttemptCeiling, sweepLoginAttempts } = await import("@/server/rate-limit");

const quiet = { max: 1, onnotice: () => {} };
const hex = () => randomBytes(4).toString("hex");
const codeOf = (err: unknown) => (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
const codeFrom = (p: Promise<unknown>) => p.then(() => "no error", (e: unknown) => codeOf(e) ?? String(e));
const mainUrl = inject("databaseUrl");
const runRole = `${inject("databaseName")}_app`;
const owner = postgres(mainUrl, quiet);
afterAll(() => owner.end());

describe("the map on the migrated schema", () => {
  it("the run role matches it, and every table but the narrowed ones has exactly the default", async () => {
    expect(await probeAppRole(owner, runRole)).toEqual([]);
    const rows = await owner<{ t: string; held: string }[]>`
      select c.relname as t, string_agg(p, ',' order by p) as held
      from pg_class c cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and has_table_privilege(${runRole}::name, c.oid, p) group by 1`;
    const all = await owner`select tablename from pg_tables where schemaname = 'public'`;
    expect(rows).toHaveLength(all.length);
    const held = Object.fromEntries(rows.map((r) => [r.t, r.held]));
    expect(held.time_entry_tombstones).toBe("DELETE,INSERT,SELECT");
    expect(held.workspace_currency_changes).toBe("INSERT,SELECT");
    expect(held.billing_open_checkouts).toBe("DELETE,INSERT,SELECT");
    expect(held.login_attempts).toBe("DELETE,INSERT,SELECT,UPDATE");
    const other = Object.entries(held).filter(([t, h]) => !(t in APP_GRANTS.narrowed) && h !== "DELETE,INSERT,SELECT,UPDATE");
    expect(other, "a table that needs less than the default gets an entry in APP_GRANTS.narrowed").toEqual([]);
  });
});

describe("the app's narrowest paths under the map", () => {
  class Rollback extends Error {}

  it("delete, undo, the purge, the login-attempt upsert and its sweep work, and the currency history goes with its workspace; UPDATE on tombstones is refused", async () => {
    const pool = postgres(mainUrl, quiet);
    const db = drizzle(pool, { schema });
    const role = `map_probe_${hex()}`;
    const [{ me, at }] = (await pool`select current_user::text as me, current_database()::text as at`) as unknown as [{ me: string; at: string }];
    const seen: Record<string, unknown> = {};
    const userId = crypto.randomUUID();
    await db.insert(schema.user).values({ id: userId, name: "map", email: `map-${userId.slice(0, 8)}@example.test` });
    const m = await resolveMembership(db, userId, await createWorkspace(db, userId, "Map"));
    const doomed = await createWorkspace(db, userId, "Map 2");
    current.ctx = { user: { id: userId, name: "t", email: "t@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m!.workspace, role: m!.role, sessionId: "s" };
    try {
      await db.transaction(async (tx) => {
        await tx.execute(dsql.raw(`create role ${role} nologin`));
        for (const s of appGrantStatements(role, me, at)) await tx.execute(dsql.raw(s));
        await tx.execute(dsql.raw(`set local role ${role}`));
        dbOverride.db = tx;

        const made = await te.createEntry({ startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z", confirmed: true });
        if (!made.ok) throw new Error(made.error);
        const gone = await te.deleteEntry(made.value.id);
        if (!gone.ok) throw new Error(gone.error);
        seen.restored = (await te.restoreEntry(gone.value.undoToken)).ok;
        seen.deletedAgain = (await te.deleteEntry(made.value.id)).ok;
        seen.update = await codeFrom(tx.transaction((sp) => sp.update(schema.timeEntryTombstones).set({ description: "y" })));
        seen.purge = (await purgeExpiredTombstones(tx)).skipped;

        const ceiling = createAttemptCeiling();
        const key = randomBytes(32).toString("base64url"); // 43 characters, as a real key digest
        const then = Date.now() - 48 * 3_600_000;
        await ceiling.fail(key, then);
        await ceiling.fail(key, then);
        seen.attempts = (await tx.select().from(schema.loginAttempts).where(eq(schema.loginAttempts.key, key)))[0]?.attempts;
        await sweepLoginAttempts(Date.now(), 10_000);
        seen.left = (await tx.select().from(schema.loginAttempts).where(eq(schema.loginAttempts.key, key))).length;

        await tx.insert(schema.workspaceCurrencyChanges).values({ workspaceId: doomed, fromCurrency: "USD", toCurrency: "EUR", changedBy: userId });
        const history = () => tx.$count(schema.workspaceCurrencyChanges, eq(schema.workspaceCurrencyChanges.workspaceId, doomed));
        seen.history = await history();
        await tx.delete(schema.workspaces).where(eq(schema.workspaces.id, doomed));
        seen.historyLeft = await history();
        throw new Rollback();
      });
    } catch (err) {
      if (!(err instanceof Rollback)) throw err;
    } finally {
      dbOverride.db = undefined;
      await pool.end();
    }
    expect(seen).toEqual({ restored: true, deletedAgain: true, update: "42501", purge: null, attempts: 2, left: 0, history: 1, historyLeft: 0 });
  });
});

describe("what a login as the run role is refused", () => {
  let app: postgres.Sql;
  let me: string;
  beforeAll(async () => {
    app = postgres(inject("appDatabaseUrl"), quiet);
    me = (await owner<{ me: string }[]>`select current_user::text as me`)[0]!.me;
    // Some of these act on the whole testing server, so none is sent unless the login really is a restricted one.
    const [login] = await app`select rolname::text as who, rolsuper or rolcreatedb or rolcreaterole as powerful from pg_roles where rolname = session_user`;
    if (login?.who !== runRole || login.powerful) throw new Error(`refusing to try the denials as ${login?.who}: it is not the restricted run role`);
  });
  afterAll(() => app.end());

  it.each([
    ["CREATE TABLE", "create table nope (id int)"],
    ["ALTER TABLE", "alter table tags add column nope int"],
    ["DROP TABLE", "drop table tags"],
    ["CREATE SCHEMA", "create schema nope"],
    ["TRUNCATE", "truncate tags"],
    ["COPY TO PROGRAM", "copy (select 1) to program 'true'"],
    ["the migration journal", "select * from drizzle.__drizzle_migrations"],
    ["pg_read_file", "select pg_read_file('PG_VERSION')"],
    ["pg_ls_dir", "select pg_ls_dir('.')"],
    ["ALTER SYSTEM", "alter system set work_mem = '4MB'"],
    ["CREATE ROLE", "create role nope_role"],
    ["CREATE DATABASE", "create database nope_db"],
    ["CREATE EXTENSION", "create extension file_fdw"],
    ["UPDATE on tombstones", "update time_entry_tombstones set description = 'x'"],
    ["UPDATE on the currency history", "update workspace_currency_changes set to_currency = 'EUR'"],
    ["DELETE on the currency history", "delete from workspace_currency_changes"],
  ])("%s", async (_what, statement) => {
    expect(await codeFrom(app.unsafe(statement))).toBe("42501");
  });

  it("SET ROLE to the owner, and ending the owner's sessions", async () => {
    expect((await app`select session_user::text as who`)[0]!.who).toBe(runRole);
    expect(await codeFrom(app.unsafe(`set role "${me}"`))).toBe("42501");
    const [{ pid }] = (await owner`select pg_backend_pid() as pid`) as unknown as [{ pid: number }];
    expect(await codeFrom(app`select pg_terminate_backend(${pid})`)).toBe("42501");
  });
});

describe("granting a database of its own", () => {
  let db: ThrowawayDb;
  let sql: postgres.Sql;
  let role: string;
  beforeAll(async () => {
    db = await createThrowawayDb("ci");
    await runMigrations(db.url);
  }, 225_000);
  afterAll(() => db?.drop(), 225_000);
  beforeEach(() => {
    sql = postgres(db.url, quiet);
    role = `grant_probe_${hex()}`;
  });
  afterEach(async () => {
    if ((await sql`select 1 from pg_roles where rolname = ${role}`).length) await sql.unsafe(`drop owned by ${role}; drop role ${role}`);
    await sql.end();
  });

  const acls = () => sql`
    select 'class' as kind, oid::text, xmin::text, relacl::text as acl from pg_class where relnamespace = 'public'::regnamespace
    union all select 'default', oid::text, xmin::text, defaclacl::text from pg_default_acl
    union all select 'schema', oid::text, xmin::text, nspacl::text from pg_namespace where nspname = 'public'
    union all select 'role', oid::text, xmin::text, rolcanlogin::text from pg_authid where rolname = ${role}
    union all select 'database', oid::text, xmin::text, datacl::text from pg_database where datname = current_database() order by 1, 2`;

  it("creates a role that cannot log in and matches the map; a second run writes no catalog row", async () => {
    expect(await probeAppRole(sql, role)).toEqual([`role ${role} does not exist`]);
    await grantAppRole(sql, role);
    expect(await probeAppRole(sql, role)).toEqual([]);
    expect(await sql`select rolcanlogin, rolsuper from pg_roles where rolname = ${role}`).toEqual([{ rolcanlogin: false, rolsuper: false }]);
    const before = await acls();
    await grantAppRole(sql, role);
    expect(await acls()).toEqual(before);
  });

  it("a table created later gets the default at once, without another grant run", async () => {
    await grantAppRole(sql, role);
    await sql`create table later_probe (id int generated always as identity)`;
    try {
      expect(await probeAppRole(sql, role)).toEqual([]);
    } finally {
      await sql`drop table later_probe`;
    }
  });

  it("the probe names a privilege that is missing or extra, and a second run puts back what the map gives", async () => {
    await grantAppRole(sql, role);
    await sql.unsafe(`grant update on time_entry_tombstones to ${role}; revoke select on tags from ${role}; alter role ${role} createdb`);
    expect(await probeAppRole(sql, role)).toEqual([
      `${role} has rolcreatedb`,
      `${role} lacks SELECT on tags`,
      `${role} has UPDATE on time_entry_tombstones, which its map does not give`,
    ]);
    await grantAppRole(sql, role);
    expect(await probeAppRole(sql, role)).toEqual([]);
    await sql.unsafe(`grant truncate on tags to ${role}`);
    await expect(migrateDatabase(db.url, { role })).rejects.toThrow(/has TRUNCATE on tags, which its map does not give/);
  });

  it("says which login an app server uses: the run role's, the owner's, or none yet", async () => {
    const asServer = { ...quiet, connection: { application_name: "hourglass-app" } };
    const { role: login, url } = await createRunRole(db.url, db.name);
    expect(await appLoginProblem(db.url, login)).toBe(`no app server is connected as ${login}`);
    const app = postgres(url, asServer);
    const asOwner = postgres(db.url, asServer);
    try {
      await app`select 1`;
      expect(await appLoginProblem(db.url, login)).toBeNull();
      const [{ me }] = (await asOwner`select current_user::text as me`) as unknown as [{ me: string }];
      expect(await appLoginProblem(db.url, login)).toBe(`an app server is connected as ${me}, not as ${login}`);
    } finally {
      await app.end();
      await asOwner.end();
    }
  });

  it("a login that cannot be made has its password in no part of the error, not even in the statement", async () => {
    await createRunRole(db.url, db.name).catch(() => {}); // taken, by this or by the test before
    const err = await createRunRole(db.url, db.name).then(() => null, (e: unknown) => e as Error & { query?: string });
    const password = secrets.at(-1)!;
    expect(password).toMatch(/^[0-9a-f]{64}$/);
    expect(codeOf(err)).toBe("42710");
    expect(err!.query).toContain("CREATE ROLE");
    expect(inspect(err, { showHidden: true, depth: null })).not.toContain(password);
  });

  it("keeps LOGIN on a role that has it, so an older deploy cannot lock the app out later", async () => {
    await sql.unsafe(`create role ${role} login`);
    await grantAppRole(sql, role);
    expect((await sql`select rolcanlogin from pg_roles where rolname = ${role}`)[0]!.rolcanlogin).toBe(true);
  });

  it("migrateDatabase rejects when the map names no such table, and leaves no role and no grant behind", async () => {
    const before = await acls();
    const grants = { ...APP_GRANTS, narrowed: { no_such_table: ["SELECT"] as const } };
    expect(await codeFrom(migrateDatabase(db.url, { role, grants }))).toBe("42P01");
    expect(await sql`select 1 from pg_roles where rolname = ${role}`).toHaveLength(0);
    expect(await acls()).toEqual(before);
    await grantAppRole(sql, role);
    expect(await probeAppRole(sql, role, grants)).toContain("the map narrows no_such_table, which is not a table in schema public");
  });

  it("the app's reads and writes go through while a grant transaction is open", async () => {
    const granting = await sql.reserve();
    const app = postgres(db.url, { ...quiet, connection: { lock_timeout: 1000 } });
    try {
      await granting.unsafe(`begin; create role ${role}`);
      const [{ me }] = (await granting`select current_user::text as me`) as unknown as [{ me: string }];
      for (const s of appGrantStatements(role, me, db.name)) await granting.unsafe(s);
      await app`insert into app_meta (key, value) values (${role}, '1')`;
      await app`update app_meta set value = '2' where key = ${role}`;
      expect((await app`delete from app_meta where key = ${role} returning value`)[0]!.value).toBe("2");
    } finally {
      await granting.unsafe("rollback");
      granting.release();
      await app.end();
    }
  });

  /** Runs `start` while `hold` has a transaction open, and returns once the started session waits on `event`. */
  async function whileHeld(hold: string, event: string, during: () => Promise<void>) {
    const holder = postgres(db.url, quiet);
    const granter = postgres(db.url, { ...quiet, connection: { application_name: role } });
    try {
      await holder.unsafe(`begin; ${hold}`);
      const granted = grantAppRole(granter, role);
      granted.catch(() => {});
      await vi.waitFor(async () => {
        const [b] = await sql`select wait_event from pg_stat_activity where application_name = ${role}`;
        expect(b?.wait_event).toBe(event);
      }, { timeout: 4000, interval: 50 });
      await during();
      await holder.unsafe("commit");
      await granted;
    } finally {
      await holder.end();
      await granter.end();
    }
    expect(await sql`select 1 from pg_roles where rolname = ${role}`).toHaveLength(1);
    expect(await probeAppRole(sql, role)).toEqual([]);
  }

  it("a CREATE ROLE that loses the race carries on with the winner's role", async () => {
    await whileHeld(`create role ${role} nologin`, "transactionid", async () => {});
  });

  it("two grant runs on one database take turns", async () => {
    await whileHeld(`select pg_advisory_xact_lock(${APP_GRANT_LOCK_KEY})`, "advisory", async () => {
      expect(await sql`select 1 from pg_roles where rolname = ${role}`).toHaveLength(0);
    });
  });
});

describe("the login of a rehearsal copy (CLK-104)", () => {
  it("is made like CI's: it reads and writes rows, changes no table, and goes with the copy", async () => {
    const copy = await createRehearsalDb(rehearsalDbName("0123456789ab"));
    let login = "";
    try {
      await runMigrations(copy.url);
      const made = await createRunRole(copy.url, copy.name);
      login = made.role;
      expect(login).toBe(`${copy.name}_app`);
      const app = postgres(made.url, quiet);
      const ownerOfCopy = postgres(copy.url, quiet);
      try {
        expect(await probeAppRole(ownerOfCopy, login)).toEqual([]);
        await app`insert into app_meta (key, value) values ('probe', '1')`;
        expect((await app`delete from app_meta where key = 'probe' returning value`)[0]!.value).toBe("1");
        expect(await codeFrom(app`create table nope (id int)`)).toBe("42501");
        expect(await codeFrom(app`drop table tags`)).toBe("42501");
      } finally {
        await app.end();
        await ownerOfCopy.end();
      }
    } finally {
      await copy.drop();
    }
    expect(await owner`select 1 from pg_roles where rolname = ${login}`).toHaveLength(0);
  }, 225_000);
});
