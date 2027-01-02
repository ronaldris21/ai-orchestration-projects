// CLK-444: this is the code that removes customer data for good. It runs on its own migrated database: a purge on the
// shared one could pick up another test's workspace. `digests` reads every table whole, so a row that changes or goes
// missing anywhere outside the purged workspace fails the test.
import { eq, is, isNull, sql as dsql } from "drizzle-orm";
import { PgTable, getTableConfig, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { startPurger } from "@/instrumentation-node";
import { PURGE_LOCK_KEY, purgeStatus, startTombstonePurger } from "@/server/tombstone-purge";
import { LEFT_TO_CASCADE, PURGE_ORDER, WORKSPACE_PURGE_LOCK_KEY, purgeDeleted, purgeOneWorkspace, workspacePurgeStatus } from "@/server/workspace-purge";
import { createWorkspace } from "@/server/workspaces";
import { MIGRATION_LOCK_KEY, type MigratedThrowawayDb, createMigratedThrowawayDb } from "../../scripts/lib/db";

const { billableRates, billingCheckouts, billingOpenCheckouts, billingSubscriptions, clients, projects, tags, timeEntries, timeEntryTags, timeEntryTombstones, user, workspaceCurrencyChanges, workspaceInvites, workspaceMembers, workspaces } = schema;

let own: MigratedThrowawayDb;
let sql: postgres.Sql;
let db: ReturnType<typeof drizzle<typeof schema>>;
const holders: postgres.ReservedSql[] = [];

async function letGo() {
  for (const h of holders.splice(0)) {
    await h.unsafe("rollback").catch(() => {});
    h.release();
  }
}
/** A second connection with an open transaction, rolled back by `letGo`. */
async function holdOpen(statement: string) {
  const c = await sql.reserve();
  holders.push(c);
  await c.unsafe("begin");
  await c.unsafe(statement);
}

beforeAll(async () => {
  own = await createMigratedThrowawayDb("ci");
  // What the app itself connects with. The fixtures below use the owner.
  process.env.DATABASE_URL = own.appUrl;
  sql = postgres(own.url, { max: 6, onnotice: () => {} });
  db = drizzle(sql, { schema });
});
afterAll(async () => {
  await letGo();
  await sql?.end();
  await own?.drop();
});

const tablesIn = (exports: Record<string, unknown>) => Object.values(exports).filter((v): v is PgTable => is(v, PgTable)).map((t) => getTableConfig(t));
const tenantTables = tablesIn(schema).filter((t) => t.columns.some((c) => c.name === "workspace_id")).map((t) => t.name);

/** Rows per table that belong to the workspace, its own row included. */
async function rowsOf(workspaceId: string) {
  const counts: Record<string, number> = {};
  for (const name of tenantTables) counts[name] = (await sql<{ n: number }[]>`select count(*)::int as n from ${sql(name)} where workspace_id = ${workspaceId}`)[0]!.n;
  counts.workspaces = (await sql<{ n: number }[]>`select count(*)::int as n from workspaces where id = ${workspaceId}`)[0]!.n;
  return counts;
}
const allZero = () => Object.fromEntries([...tenantTables, "workspaces"].map((name) => [name, 0]));

/** Row count and digest of every table in the database, leaving out the rows of the workspaces named. */
async function digests(...without: string[]) {
  const out: Record<string, string> = {};
  for (const { name } of tablesIn(schema)) {
    const column = name === "workspaces" ? "id" : "workspace_id";
    const rest = name === "workspaces" || tenantTables.includes(name) ? sql`where ${sql(column)} <> all(${without}::uuid[])` : sql``;
    const [row] = await sql<{ d: string }[]>`select count(*) || ':' || md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as d from ${sql(name)} t ${rest}`;
    out[name] = row!.d;
  }
  return out;
}

const START = new Date("2026-12-01T09:00:00Z");
const END = new Date("2026-12-01T10:00:00Z");
const person = async (name: string) => (await db.insert(user).values({ id: crypto.randomUUID(), name, email: `${crypto.randomUUID()}@example.test` }).returning())[0]!.id;

const subscriptionOf = (workspaceId: string) =>
  ({ workspaceId, provider: "test", externalId: `sub_${workspaceId}`, customerId: "cus_1", status: "active", seats: 2, syncedSeq: 1n, syncedAt: START, createdAt: START }) as const;

/** The one row a purge keeps: somebody is charged until the provider has stopped. Taken out, so that `digests` can read the rest. */
async function takeKeptSubscription(workspaceId: string) {
  const kept = await db.delete(billingSubscriptions).where(eq(billingSubscriptions.externalId, `sub_${workspaceId}`)).returning();
  expect(kept).toEqual([expect.objectContaining({ ...subscriptionOf(workspaceId), workspaceId: null })]);
}

/** A workspace with more than one batch of 3 in the big tables and something in every table. `guest` is a member too. */
async function fullWorkspace(name: string, owner: string, guest: string) {
  const workspaceId = await createWorkspace(db, owner, name);
  await db.insert(workspaceMembers).values({ workspaceId, userId: guest });
  const c = await db.insert(clients).values(["c1", "c2"].map((n) => ({ workspaceId, name: n }))).returning();
  const p = await db.insert(projects).values(["p1", "p2", "p3", "p4"].map((n, i) => ({ workspaceId, name: n, color: "#112233", clientId: c[i % 2]!.id }))).returning();
  const t = await db.insert(tags).values(["t1", "t2"].map((n) => ({ workspaceId, name: n }))).returning();
  const done = Array.from({ length: 7 }, (_, i) => ({ workspaceId, userId: i % 2 ? owner : guest, projectId: p[i % 4]!.id, description: `${name} ${i}`, startedAt: START, endedAt: END, durationSeconds: 3600 }));
  const entries = await db.insert(timeEntries).values([...done, { workspaceId, userId: owner, projectId: p[0]!.id, description: "running", startedAt: START }]).returning();
  await db.insert(timeEntryTags).values(entries.flatMap((e) => t.map((tag) => ({ workspaceId, timeEntryId: e.id, tagId: tag.id }))));
  const tomb = { workspaceId, userId: owner, deletedBy: owner, description: "undo me", startedAt: START, endedAt: END, billable: false, createdAt: START, expiresAt: new Date(Date.now() + 3_600_000) };
  await db.insert(timeEntryTombstones).values(Array.from({ length: 4 }, () => ({ ...tomb, entryId: crypto.randomUUID() })));
  await db.insert(billableRates).values([{}, { projectId: p[1]!.id }, { userId: guest }].map((scope) => ({ workspaceId, currency: "USD", rateMinor: 5000, effectiveFrom: START, ...scope })));
  await db.insert(workspaceInvites).values({ workspaceId, email: "guest@example.test", token: crypto.randomUUID(), invitedBy: owner, expiresAt: new Date(Date.now() + 3_600_000) });
  await db.insert(workspaceCurrencyChanges).values({ workspaceId, fromCurrency: "USD", toCurrency: "EUR", changedBy: owner });
  const [checkout] = await db.insert(billingCheckouts).values({ workspaceId, provider: "test", priceKey: "team_monthly", seats: 2, trialDays: 0, expiresAt: END }).returning();
  await db.insert(billingOpenCheckouts).values({ workspaceId, checkoutId: checkout!.id });
  await db.insert(billingSubscriptions).values(subscriptionOf(workspaceId));
  return workspaceId;
}

const setDate = (id: string, interval: string | null) => db.update(workspaces).set({ purgeAt: interval === null ? null : dsql`now() + ${interval}::interval` }).where(eq(workspaces.id, id));

function pgCode(e: unknown): string | undefined {
  for (let c = e, i = 0; c && typeof c === "object" && i < 4; c = (c as { cause?: unknown }).cause, i++) {
    const code = (c as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

/** The same database, calling `after` once each of its transactions has committed. */
const afterEachBatch = (after: () => Promise<unknown>): typeof db =>
  Object.assign(Object.create(db) as typeof db, {
    transaction: async (...args: Parameters<typeof db.transaction>) => {
      const result = await db.transaction(...args);
      await after();
      return result;
    },
  });

/** Two full workspaces that share both their people. Nothing is marked yet. */
let doomed: string;
let other: string;
beforeEach(async () => {
  await letGo();
  await db.update(workspaces).set({ purgeAt: null });
  await db.delete(billingSubscriptions).where(isNull(billingSubscriptions.workspaceId));
  const [alice, bob] = [await person("Alice"), await person("Bob")];
  doomed = await fullWorkspace("Doomed Co", alice, bob);
  other = await fullWorkspace("Other Co", bob, alice);
});

describe("a workspace whose date has passed", () => {
  it("is removed with everything in it, in batches, and leaves the other workspace as it was", async () => {
    for (const ws of [doomed, other]) for (const [name, n] of Object.entries(await rowsOf(ws))) expect(n, `${name} has a row to lose`).toBeGreaterThan(0);
    const before = await digests(doomed);
    const otherRows = await rowsOf(other);
    await setDate(doomed, "-1 second");
    let transactions = 0;

    const purge = await purgeOneWorkspace(afterEachBatch(async () => void transactions++), { batch: 3 });

    // 2 members, 1 invite, 4 tombstones, 8 entries, 3 rates, 4 projects, 2 clients, 2 tags and the workspace.
    expect(purge).toEqual({ workspaceId: doomed, deleted: 27, done: true });
    // In threes: 1 + 1 + 2 + 3 + 2 + 2 + 1 + 1, and the workspace.
    expect(transactions).toBe(14);
    expect(await rowsOf(doomed)).toEqual(allZero());
    expect(await digests(doomed)).toEqual(before);
    await takeKeptSubscription(doomed);
    expect(await digests()).toEqual(before);
    expect(await rowsOf(other)).toEqual(otherRows);
    expect(await purgeOneWorkspace(db)).toBeNull();
  });

  it("needs no more than the app role's grants, and no DELETE on a table it leaves to a cascade", async () => {
    const before = await digests(doomed);
    await setDate(doomed, "-1 second");
    for (const name of Object.keys(LEFT_TO_CASCADE)) await sql`revoke delete on ${sql(name)} from ${sql(own.appRole)}`;
    const app = postgres(own.appUrl, { max: 1, onnotice: () => {} });
    try {
      expect(await app`select current_user::text as who`).toEqual([{ who: own.appRole }]);
      expect(await purgeOneWorkspace(drizzle(app, { schema }))).toEqual({ workspaceId: doomed, deleted: 27, done: true });
    } finally {
      await app.end();
      for (const name of Object.keys(LEFT_TO_CASCADE)) await sql`grant delete on ${sql(name)} to ${sql(own.appRole)}`;
    }
    expect(await rowsOf(doomed)).toEqual(allZero());
    await takeKeptSubscription(doomed);
    expect(await digests()).toEqual(before);
  });

  it("goes one workspace per call, the longest due first", async () => {
    await setDate(doomed, "-1 minute");
    await setDate(other, "-1 hour");
    expect(await purgeOneWorkspace(db)).toMatchObject({ workspaceId: other, done: true });
    expect(await rowsOf(doomed)).toMatchObject({ workspaces: 1, time_entries: 8 });
    expect(await purgeOneWorkspace(db)).toMatchObject({ workspaceId: doomed, done: true });
  });

  it("stops when its time is up and goes on from there the next time", async () => {
    const before = await digests(doomed);
    await setDate(doomed, "-1 second");
    const seen: number[] = [];
    let purge = await purgeOneWorkspace(db, { batch: 3, budgetMs: 0 });
    while (purge && !purge.done && seen.length < 50) {
      seen.push(purge.deleted);
      purge = await purgeOneWorkspace(db, { batch: 3, budgetMs: 0 });
    }
    expect(seen).toEqual([2, 1, 3, 1, 3, 3, 2, 3, 3, 1, 2, 2]);
    expect(purge).toEqual({ workspaceId: doomed, deleted: 1, done: true });
    await takeKeptSubscription(doomed);
    expect(await digests()).toEqual(before);
  });

  it("loses its people and invites before anything else, so an older version can't open it half removed", async () => {
    const full = await rowsOf(doomed);
    await setDate(doomed, "-1 second");
    const after: Record<string, number>[] = [];
    await purgeOneWorkspace(afterEachBatch(async () => void after.push(await rowsOf(doomed))), { batch: 1 });
    const data = Object.keys(full).filter((name) => name !== "workspace_members" && name !== "workspace_invites");
    const firstLoss = after.find((rows) => data.some((name) => rows[name]! < full[name]!));
    expect(firstLoss).toMatchObject({ workspace_members: 0, workspace_invites: 0 });
  });

  it("takes an entry that came in late on its next run", async () => {
    const before = await digests(doomed);
    await setDate(doomed, "-1 second");
    const [project] = await db.select().from(projects).where(eq(projects.workspaceId, doomed));
    let late = false;
    const withLateEntry = afterEachBatch(async () => {
      if (late || (await rowsOf(doomed)).time_entries! > 0) return;
      late = true;
      await db.insert(timeEntries).values({ workspaceId: doomed, userId: await person("Late"), projectId: project!.id, startedAt: START });
    });
    // An entry restricts the delete of its project.
    expect(pgCode(await purgeOneWorkspace(withLateEntry).catch((e: unknown) => e))).toBe("23001");
    expect(await rowsOf(doomed)).toMatchObject({ time_entries: 1, projects: 4, workspaces: 1 });
    expect(await purgeOneWorkspace(db)).toMatchObject({ workspaceId: doomed, done: true });
    expect(await rowsOf(doomed)).toEqual(allZero());
    await takeKeptSubscription(doomed);
    // The person who made the late entry is new, and stays.
    expect(await digests()).toEqual({ ...before, user: expect.any(String) as string });
  });
});

describe("nothing is touched without a date that has passed", () => {
  it.each([
    ["no date", null],
    ["a date in the future", "1 minute"],
  ])("%s", async (_, date) => {
    await setDate(doomed, date);
    const before = await digests();
    expect(await purgeOneWorkspace(db)).toBeNull();
    expect(await digests()).toEqual(before);
  });

  it.each([
    ["taken away", null],
    ["put off", "1 day"],
  ])("a date %s between two batches: the rest stays", async (_, date) => {
    await setDate(doomed, "-1 second");
    const before = await digests(doomed);
    const rows = await rowsOf(doomed);
    const purge = await purgeOneWorkspace(afterEachBatch(() => setDate(doomed, date)), { batch: 3 });
    expect(purge).toEqual({ workspaceId: doomed, deleted: 2, done: false });
    expect(await rowsOf(doomed)).toEqual({ ...rows, workspace_members: 0 });
    expect(await digests(doomed)).toEqual(before);
    expect(await purgeOneWorkspace(db)).toBeNull();
  });
});

// The row lock and the subquery already guard these, so only the statements show that each DELETE also stands on its own.
it("every DELETE it sends names the workspace, outside its subquery too, and reads the date", async () => {
  await setDate(doomed, "-1 second");
  const deletes: string[] = [];
  const logQuery = (query: string, params: unknown[]) => {
    if (!/^\s*delete\b/i.test(query)) return;
    deletes.push(query.replace(/\$(\d+)/g, (_, n: string) => String(params[Number(n) - 1])).replace(/\s+/g, " ").trim());
  };
  await purgeOneWorkspace(drizzle(sql, { schema, logger: { logQuery } }));
  expect(deletes).toEqual([
    ...PURGE_ORDER.map(({ table, batch }) => {
      const name = `"${getTableConfig(table).name}"`;
      const rows = `select ctid from ${name} where workspace_id = ${doomed} limit ${batch}`;
      return `delete from ${name} where workspace_id = ${doomed} and ctid = any(array(${rows})) and exists (select 1 from "workspaces" w where w.id = ${doomed} and w.purge_at <= now())`;
    }),
    `delete from "workspaces" where id = ${doomed} and purge_at <= now()`,
  ]);
});

describe("it never waits long", () => {
  it("gives up on a held row and goes on next time", async () => {
    const before = await digests(doomed);
    await setDate(doomed, "-1 second");
    const [held] = await db.select().from(timeEntries).where(eq(timeEntries.workspaceId, doomed));
    await holdOpen(`select 1 from time_entries where id = '${held!.id}' for update`);
    const started = Date.now();
    expect(pgCode(await purgeOneWorkspace(db).catch((e: unknown) => e))).toBe("55P03");
    // Well under the 15 s an app statement may take.
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await rowsOf(doomed)).toMatchObject({ time_entry_tombstones: 0, time_entries: 8, workspaces: 1 });
    await letGo();
    expect(await purgeOneWorkspace(db)).toMatchObject({ workspaceId: doomed, done: true });
    await takeKeptSubscription(doomed);
    expect(await digests()).toEqual(before);
  });

  it("leaves a workspace whose row someone holds", async () => {
    await setDate(doomed, "-1 second");
    const before = await digests();
    await holdOpen(`select 1 from workspaces where id = '${doomed}' for no key update`);
    expect(await purgeOneWorkspace(db)).toEqual({ workspaceId: doomed, deleted: 0, done: false });
    expect(await digests()).toEqual(before);
  });

  it("does nothing while another process purges, under a lock of its own", async () => {
    expect(new Set([WORKSPACE_PURGE_LOCK_KEY, PURGE_LOCK_KEY, MIGRATION_LOCK_KEY, "7526191642779673956"]).size).toBe(4);
    await setDate(doomed, "-1 second");
    const before = await digests();
    await holdOpen(`select pg_advisory_xact_lock(${WORKSPACE_PURGE_LOCK_KEY}::bigint)`);
    expect(await purgeOneWorkspace(db)).toBeNull();
    expect(await digests()).toEqual(before);
  });
});

describe("a new table", () => {
  /** Tables with a workspace_id that neither list names, and names in a list that no longer exist. */
  const unknown = (exports: Record<string, unknown>) => {
    const real = tablesIn(exports).filter((t) => t.columns.some((c) => c.name === "workspace_id")).map((t) => t.name);
    const listed = [...PURGE_ORDER.map((o) => getTableConfig(o.table).name), ...Object.keys(LEFT_TO_CASCADE)];
    return [...real.filter((n) => !listed.includes(n)), ...listed.filter((n) => !real.includes(n))];
  };

  it("every table with a workspace_id is purged or left to a cascade", () => {
    expect(unknown(schema), "add it to PURGE_ORDER in src/server/workspace-purge.ts, before the tables it references, or to LEFT_TO_CASCADE with the reason").toEqual([]);
    expect(Object.values(LEFT_TO_CASCADE).every((reason) => reason.length > 20)).toBe(true);
  });

  it("is caught when neither list names it", () => {
    const planted = pgTable("planted", { workspaceId: uuid("workspace_id").notNull(), note: text("note") });
    expect(unknown({ ...schema, planted })).toEqual(["planted"]);
  });
});

describe("the job", () => {
  const app = { version: "t", env: "test" };
  const run = async (on = db) => {
    const lines: Record<string, unknown>[] = [];
    await purgeDeleted({ write: (l) => void lines.push(JSON.parse(l) as Record<string, unknown>), app, db: on });
    return lines;
  };

  it("writes one line for a purged workspace, and none when there is nothing to do", async () => {
    expect(await run()).toEqual([]);
    await setDate(doomed, "-1 second");
    const lines = await run();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: "info", evt: "workspace_purge", workspaceId: doomed, deleted: 27, done: true, error: null });
    expect(JSON.stringify(lines)).not.toContain("Doomed");
    expect(await run()).toEqual([]);
  });

  it("writes which workspace failed and how far it got, and does not throw", async () => {
    await setDate(doomed, "-1 second");
    await holdOpen(`select 1 from time_entries where workspace_id = '${doomed}' for update`);
    const lines = await run();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: "warn", evt: "workspace_purge", workspaceId: doomed, deleted: 7, done: false, error: { pgCode: "55P03" } });
  });

  it("goes on with the next due workspace when one fails, and tries the failed one again in the next run", async () => {
    const third = await fullWorkspace("Third Co", await person("Carol"), await person("Dave"));
    const [project] = await db.select().from(projects).where(eq(projects.workspaceId, doomed));
    // The app and the database refuse such an entry, so it is written with the foreign keys off. The key on project_id alone
    // restricts the delete of the project. When that key is dropped (CLK-135, contract), this needs another way to fail.
    const erin = await person("Erin");
    const [blocker] = await db.transaction(async (tx) => {
      await tx.execute(dsql`set local session_replication_role = replica`);
      return tx.insert(timeEntries).values({ workspaceId: third, userId: erin, projectId: project!.id, startedAt: START }).returning();
    });
    await setDate(doomed, "-1 hour");
    await setDate(other, "-1 minute");
    const before = await digests(doomed, other);

    const lines = await run();

    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ level: "error", workspaceId: doomed, done: false, error: { pgCode: "23001" } });
    expect(lines[1]).toMatchObject({ level: "info", workspaceId: other, deleted: 27, done: true, error: null });
    expect(await rowsOf(other)).toEqual(allZero());
    expect(await rowsOf(doomed)).toMatchObject({ projects: 4, workspaces: 1 });
    expect(await digests(doomed, other)).toEqual(before);

    await db.delete(timeEntries).where(eq(timeEntries.id, blocker!.id));
    expect(await run()).toMatchObject([{ level: "info", workspaceId: doomed, done: true }]);
    expect(await rowsOf(doomed)).toEqual(allZero());
  });

  it("alerts once about a workspace that is hours past its date, also when its rows are cut off by the statement limit", async () => {
    expect(await run()).toEqual([]);
    expect(workspacePurgeStatus()).toEqual({ overdue: 0 });
    // The app's own limit is 15 s. The same cut, sooner.
    const hurried = postgres(own.url, { max: 2, onnotice: () => {}, connection: { statement_timeout: 200 } });
    const cut = () => run(drizzle(hurried, { schema }));
    await sql`create function stall() returns trigger language plpgsql as 'begin perform pg_sleep(30); return old; end'`;
    await sql`create trigger stall before delete on workspace_members for each row execute function stall()`;
    try {
      await setDate(doomed, "-1 hour");
      expect(await cut()).toMatchObject([{ level: "error", evt: "workspace_purge", workspaceId: doomed, deleted: 0, done: false, error: { pgCode: "57014" } }]);
      expect(workspacePurgeStatus()).toEqual({ overdue: 0 });

      await setDate(doomed, "-3 hours");
      const lines = await cut();
      expect(lines.map((l) => l.evt)).toEqual(["workspace_purge", "workspace_purge_overdue"]);
      expect(lines[1]).toMatchObject({ level: "error", overdue: 1, workspaceId: doomed });
      expect(JSON.stringify(lines)).not.toContain("Doomed");
      expect(workspacePurgeStatus()).toEqual({ overdue: 1 });
      // Still late a minute later: the failure is logged again, the alert is not.
      expect((await cut()).map((l) => l.evt)).toEqual(["workspace_purge"]);
    } finally {
      await sql`drop function stall() cascade`;
      await hurried.end();
    }
    expect((await run()).map((l) => l.evt)).toEqual(["workspace_purge"]);
    expect(workspacePurgeStatus()).toEqual({ overdue: 0 });
  });

  it("says it can't tell when the check itself fails", async () => {
    await expect(purgeDeleted({ write: () => {}, app, db: {} as typeof db })).resolves.toBeUndefined();
    expect(workspacePurgeStatus()).toEqual({ overdue: null });
  });

  it("never throws, not even when the line can't be written", async () => {
    await setDate(doomed, "-1 second");
    const broken = () => {
      throw new Error("stderr is gone");
    };
    await expect(purgeDeleted({ write: broken, app, db })).resolves.toBeUndefined();
  });

  it("runs in the app after the tombstone purge, whose own result it leaves alone", async () => {
    await setDate(doomed, "-1 second");
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      await startPurger();
      await vi.waitFor(() => expect(purgeStatus().lastDrainedAt).not.toBeNull(), { timeout: 15_000, interval: 50 });
      expect(await rowsOf(doomed)).toEqual(allZero());
      const events = stderr.mock.calls.map(([l]) => (JSON.parse(String(l)) as { evt: string }).evt);
      expect(events).toEqual(["workspace_purge", "tombstone_purge"]);
    } finally {
      // Already registered, so this only returns the running one's handle.
      startTombstonePurger({ runOnce: () => Promise.reject(new Error("not started")), write: () => {}, app }).stop();
      stderr.mockRestore();
    }
  });
});
