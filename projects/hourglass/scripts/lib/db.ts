// Database helpers for scripts and tests: locked migrations and throwaway databases on the testing server.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import postgres from "postgres";
import { dbTargetProblem } from "../../src/db/target-guard";
import { APP_GRANTS, APP_ROLE, type AppGrants, RUN_ROLE_NAME, convergeAppRole, createRunRole, runRoleOf } from "./app-role";
import { registerCleanup } from "./cleanup";
import { TESTING_ADMIN_DB } from "./db-targets";
import { PROJECT_ROOT, loopbackDatabaseUrl, readEnvFile } from "./env";
import { type AppliedMigration, type ApplyOptions, applyPending } from "./migrate";
import { HOST, type Ident, pidAlive, readIdent } from "./proc";

export const MIGRATIONS_DIR = join(PROJECT_ROOT, "drizzle");

/** Fixed advisory-lock key for migrations ("hrglsmig" as ASCII). Every migrator on a database takes this lock. */
export const MIGRATION_LOCK_KEY = "7526191642780199271"; // bigint 0x6872676c736d6967

const LOCK_POLL_MS = 250;

/**
 * Takes the migration lock by polling pg_try_advisory_lock. A blocking pg_advisory_lock would keep this session's
 * snapshot open for the whole wait, and the holder's CREATE INDEX CONCURRENTLY waits for every older snapshot: the two
 * would deadlock (40P01). Each poll is its own statement, so the waiter holds no snapshot between polls.
 */
async function acquireMigrationLock(sql: postgres.Sql, onWait?: () => void): Promise<void> {
  let waited = false;
  for (;;) {
    const [got] = await sql<{ ok: boolean }[]>`select pg_try_advisory_lock(${MIGRATION_LOCK_KEY}::bigint) as ok`;
    if (got?.ok) return;
    if (!waited) onWait?.();
    waited = true;
    await new Promise((r) => setTimeout(r, LOCK_POLL_MS));
  }
}

/**
 * Applies every pending migration in drizzle/ to the database at `url`, holding a session-level Postgres advisory
 * lock for the whole run. Concurrent migrators on the same database serialize; the later ones find nothing pending.
 * Each migration runs in its own transaction under a lock_timeout (scripts/lib/migrate.ts), set only after the advisory
 * lock is taken so that waiting for another migrator is never cut short. Returns what this call applied.
 */
export async function runMigrations(
  url: string,
  opts: { onLockWait?: () => void; migrationsFolder?: string } & ApplyOptions = {},
): Promise<{ applied: number; migrations: AppliedMigration[] }> {
  // max: 1 pins every statement (lock, migrations, unlock) to one session, which owns the advisory lock.
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await acquireMigrationLock(sql, opts.onLockWait);
    try {
      await sql`set statement_timeout = 0`;
      // The deploy pipeline passes the drizzle/ folder of the exact commit it deploys.
      const migrations = await applyPending(sql, opts.migrationsFolder ?? MIGRATIONS_DIR, opts);
      return { applied: migrations.length, migrations };
    } finally {
      await sql`select pg_advisory_unlock(${MIGRATION_LOCK_KEY}::bigint)`;
    }
  } finally {
    await sql.end();
  }
}

/**
 * Migrates a database the app is served from, then makes the app role's grants match their map and proves it (app-role.ts).
 * It throws when the grants can't be made to match, so a deploy stops before its swap. Everything but the callers listed in
 * migrate-callers.test.ts migrates through here.
 */
export async function migrateDatabase(
  url: string,
  opts: Parameters<typeof runMigrations>[1] & { role?: string; grants?: AppGrants } = {},
): ReturnType<typeof runMigrations> {
  const result = await runMigrations(url, opts);
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await convergeAppRole(sql, opts.role ?? APP_ROLE, opts.grants ?? APP_GRANTS);
  } finally {
    await sql.end();
  }
  return result;
}

export type ThrowawayKind = "ci" | "preview";
export type ThrowawayDb = { name: string; url: string; drop: () => Promise<void> };
/** `url` connects as the owner, for fixtures; `appUrl` as the run's own restricted role, for the app server. */
export type MigratedThrowawayDb = ThrowawayDb & { appRole: string; appUrl: string };

/** `ci_<epoch ms>_<hex>` / `preview_<epoch ms>_<hex>`. The timestamp lets the sweeper age out orphans. */
export const THROWAWAY_NAME = /^(ci|preview)_(\d{13})_[0-9a-f]{6}$/;

/**
 * The testing server's own database, as its owner: TEST_ADMIN_DATABASE_URL when it is set, else `.env.testing`. Either one
 * is judged here, before anything connects to it. lock.ts still reads the file itself (docs/operations.md).
 */
export function testingAdminUrl(): string {
  const given = process.env.TEST_ADMIN_DATABASE_URL;
  const url = given ? loopbackDatabaseUrl(given) : readEnvFile("testing").DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL missing from .env.testing");
  const problem = dbTargetProblem(url, TESTING_ADMIN_DB);
  if (problem) throw new Error(`refusing ${given ? "TEST_ADMIN_DATABASE_URL" : "the address in .env.testing"}: ${problem}`);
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
 * Creates a fresh, empty database on the testing server with a unique name, so parallel runs never share one.
 * It is dropped by `drop()`, or on SIGINT/SIGTERM; anything left behind by a crash is removed by `sweepOrphanDbs`.
 */
export async function createThrowawayDb(kind: ThrowawayKind, tag?: OwnerTag): Promise<ThrowawayDb> {
  const name = `${kind}_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const self = readIdent(process.pid);
  const owner: DbOwner = {
    owner: "hourglass-throwaway",
    pid: process.pid,
    host: HOST,
    createdAt: new Date().toISOString(),
    ...(typeof self === "object" && self ? { pidStart: self.start } : {}),
    ...tag,
  };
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
    dropping ??= withAdmin(async (sql) => {
      await sql.unsafe(`drop database if exists "${name}" with (force)`);
      await sql.unsafe(`drop role if exists "${runRoleOf(name)}"`); // its grants went with the database
    }).then(() => unregister());
    return dropping;
  };
  const unregister = registerCleanup(drop);
  return { name, url: u.toString(), drop };
}

/** A throwaway database with all migrations applied and a login role of its own that has the app's grants. */
export async function createMigratedThrowawayDb(kind: ThrowawayKind, tag?: OwnerTag): Promise<MigratedThrowawayDb> {
  const db = await createThrowawayDb(kind, tag);
  try {
    await runMigrations(db.url);
    const { role, url } = await createRunRole(db.url, db.name);
    return { ...db, appRole: role, appUrl: url };
  } catch (err) {
    await db.drop();
    throw err;
  }
}

/** Which worktree and branch a preview belongs to, so `preview --stop` can find its own databases and no others. */
export type OwnerTag = { worktree: string; branch: string };

/**
 * Who created a throwaway database. Stored as JSON in `COMMENT ON DATABASE`, read back by the sweeper. `pidStart` is the
 * owner's `ps` start time: a reused pid has another one. Records written before CLK-173 have none of the optional fields.
 * The label is `<product>-throwaway`: products made from this base may share the testing server.
 */
export type DbOwner = { owner: `${string}-throwaway`; pid: number; host: string; createdAt: string; pidStart?: string; worktree?: string; branch?: string };

const isOwnerLabel = (v: unknown): v is DbOwner["owner"] => typeof v === "string" && /^.+-throwaway$/.test(v);

export function parseOwner(comment: string | null): DbOwner | null {
  if (!comment) return null;
  try {
    const o = JSON.parse(comment) as Record<string, unknown>;
    if (!isOwnerLabel(o.owner) || typeof o.pid !== "number" || typeof o.host !== "string") return null;
    const text = (k: string) => (typeof o[k] === "string" ? { [k]: o[k] } : {});
    return { owner: o.owner, pid: o.pid, host: o.host, createdAt: typeof o.createdAt === "string" ? o.createdAt : "", ...text("pidStart"), ...text("worktree"), ...text("branch") };
  } catch {
    return null;
  }
}

/**
 * Is the process that made this database still running? The pid must be alive and, when the record has a start time,
 * the process with that pid must have started then. A reused pid has another start time. When `ps` cannot say, or
 * finds no process for a pid that was alive a moment ago, the answer is yes, so an unreadable process never gets its
 * database dropped.
 */
export function ownerAlive(o: DbOwner, read: (pid: number) => Ident | null | "unknown" = readIdent): boolean {
  if (!pidAlive(o.pid)) return false;
  if (!o.pidStart) return true;
  const now = read(o.pid);
  return now === "unknown" || now === null || now.start === o.pidStart;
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

export type SweepResult = { dropped: string[]; kept: { name: string; reason: string }[]; droppedRoles: string[] };

/**
 * Drops run roles past the age cutoff whose database is gone: this sweep dropped it, or the process that did died in
 * between. A role is made after its database, so one without a database never gets one; one statement reads both lists.
 */
async function dropOrphanRoles(sql: postgres.Sql, madeBefore: number, only?: readonly string[]): Promise<string[]> {
  const orphans = await sql<{ rolname: string }[]>`
    select rolname::text from pg_roles r
    where rolname ~ ${RUN_ROLE_NAME.source} and not exists (select from pg_database where datname = left(r.rolname, -4))`;
  const dropped: string[] = [];
  for (const { rolname } of orphans) {
    if (Number(/\d{13}/.exec(rolname)?.[0]) >= madeBefore || (only && !only.some((db) => runRoleOf(db) === rolname))) continue;
    await sql.unsafe(`drop role if exists "${rolname}"`);
    dropped.push(rolname);
  }
  return dropped;
}

/**
 * Drops orphaned `ci_*` / `preview_*` databases on the testing server (see sweepDecision). A victim is first closed to
 * new connections, re-checked for connections, and only then dropped. Without FORCE, a session that slipped in makes
 * the DROP fail instead of being killed.
 */
export async function sweepOrphanDbs(
  opts: Partial<SweepPolicy> & { only?: readonly string[]; match?: (owner: DbOwner | null, name: string) => boolean } = {},
): Promise<SweepResult> {
  const policy: SweepPolicy = {
    now: opts.now ?? Date.now(),
    maxAgeMs: opts.maxAgeMs ?? 2 * 60 * 60 * 1000,
    unownedMaxAgeMs: opts.unownedMaxAgeMs ?? 24 * 60 * 60 * 1000,
    isOwnerAlive: opts.isOwnerAlive ?? ((o) => ownerAlive(o)),
  };
  return withAdmin(async (sql) => {
    const rows = await sql<{ datname: string; comment: string | null; connections: number }[]>`
      select d.datname, shobj_description(d.oid, 'pg_database') as comment,
             (select count(*)::int from pg_stat_activity a where a.datname = d.datname) as connections
      from pg_database d where d.datname ~ '^(ci|preview)_'`;
    const result: SweepResult = { dropped: [], kept: [], droppedRoles: [] };
    for (const r of rows) {
      if (opts.only && !opts.only.includes(r.datname)) continue;
      const owner = parseOwner(r.comment);
      if (opts.match && !opts.match(owner, r.datname)) continue;
      const decision = sweepDecision({ name: r.datname, owner, connections: r.connections }, policy);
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
    // A matched sweep (`preview --stop`) may only touch its own databases, so only their roles.
    result.droppedRoles = await dropOrphanRoles(sql, policy.now - policy.maxAgeMs, opts.match ? result.dropped : opts.only);
    return result;
  });
}
