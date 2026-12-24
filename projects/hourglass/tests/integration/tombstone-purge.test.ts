// CLK-144: expired time_entry_tombstones are deleted by a scheduled, global purge, so a deleted entry's description
// leaves the database even when its workspace never deletes again. This file runs on its own migrated database: a
// global purge on the shared integration database would delete rows that entry-undo.test.ts is inspecting in parallel.
import { randomBytes } from "node:crypto";
import { eq, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import * as schema from "@/db/schema";
import type { Context } from "@/server/context";
import { createWorkspace, resolveMembership } from "@/server/workspaces";
import { createMigratedThrowawayDb, type ThrowawayDb } from "../../scripts/lib/db";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => {
    if (!current.ctx) throw new Error("test forgot to set a caller");
    return current.ctx;
  },
}));

const te = await import("@/server/time-entries");
const { PURGE_LOCK_KEY, purgeExpiredTombstones, startTombstonePurger } = await import("@/server/tombstone-purge");

const { timeEntryTombstones } = schema;

let own: ThrowawayDb;
let sql: postgres.Sql;
let db: ReturnType<typeof drizzle<typeof schema>>;
const holders: postgres.ReservedSql[] = [];

beforeAll(async () => {
  own = await createMigratedThrowawayDb("ci");
  process.env.DATABASE_URL = own.url;
  sql = postgres(own.url, { max: 8, onnotice: () => {} });
  db = drizzle(sql, { schema });
});
afterAll(async () => {
  await sql?.end();
  await own?.drop();
});
beforeEach(async () => {
  for (const h of holders.splice(0)) {
    await h.unsafe("rollback").catch(() => {});
    h.release();
  }
  await db.delete(timeEntryTombstones);
});

const span = { startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T10:00:00Z" };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function pgCode(e: unknown): string | undefined {
  for (let c = e, i = 0; c && typeof c === "object" && i < 4; c = (c as { cause?: unknown }).cause, i++) {
    const code = (c as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return r.value;
}

async function makeUser(label: string) {
  const id = crypto.randomUUID();
  await db.insert(schema.user).values({ id, name: label, email: `${label}-${id.slice(0, 8)}@example.test` });
  return id;
}

async function actAs(userId: string, workspaceId: string) {
  const m = await resolveMembership(db, userId, workspaceId);
  if (!m || m.workspace.id !== workspaceId) throw new Error("not a member");
  current.ctx = { user: { id: userId, name: "t", email: "t@example.test", timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: m.workspace, role: m.role, sessionId: "s" };
}

/** Alice owns workspace A; Carol owns workspace B. */
async function world() {
  const alice = await makeUser("alice");
  const carol = await makeUser("carol");
  const wsA = await createWorkspace(db, alice, "A Co");
  const wsB = await createWorkspace(db, carol, "B Co");
  return { alice, carol, wsA, wsB };
}

async function deleteAs(userId: string, workspaceId: string, description: string) {
  await actAs(userId, workspaceId);
  const e = unwrap(await te.createEntry({ ...span, description }));
  return unwrap(await te.deleteEntry(e.id)).undoToken;
}

const expire = (id: string, offset = "1 second") => db.execute(dsql`update time_entry_tombstones set expires_at = now() - ${offset}::interval where id = ${id}`);
const idsIn = async (workspaceId: string) => (await db.select().from(timeEntryTombstones).where(eq(timeEntryTombstones.workspaceId, workspaceId))).map((t) => t.id);
const countWith = async (description: string) => (await db.select().from(timeEntryTombstones).where(eq(timeEntryTombstones.description, description))).length;

async function plantMany(rows: number, workspaceId: string, userId: string) {
  const now = new Date();
  const values = Array.from({ length: rows }, () => ({
    entryId: crypto.randomUUID(),
    workspaceId,
    userId,
    deletedBy: userId,
    description: "bulk",
    startedAt: now,
    endedAt: now,
    billable: false,
    createdAt: now,
    expiresAt: dsql`now() - interval '1 second'`,
  }));
  await db.insert(timeEntryTombstones).values(values);
}

/** A second connection with an open transaction, released (rolled back) before the next test. */
async function holdOpen(statement: string) {
  const c = await sql.reserve();
  holders.push(c);
  await c.unsafe("begin");
  await c.unsafe(statement);
  return c;
}

describe("the scheduled purge reaches every workspace", () => {
  it("purges an expired tombstone in a workspace that never deletes again", async () => {
    const { carol, wsB } = await world();
    const canary = `CANARY-${randomBytes(4).toString("hex")}`;
    const token = await deleteAs(carol, wsB, canary);
    expect(await countWith(canary)).toBe(1);
    await expire(token);

    const out = await purgeExpiredTombstones(db);

    expect(out).toMatchObject({ deleted: 1, more: false, skipped: null });
    expect(await idsIn(wsB)).toEqual([]);
    expect(await countWith(canary)).toBe(0);
  });

  it("keeps live tombstones and their undo still works", async () => {
    const { alice, carol, wsA, wsB } = await world();
    const liveA = await deleteAs(alice, wsA, "live a");
    const liveB = await deleteAs(carol, wsB, "live b");
    const expired = await deleteAs(carol, wsB, "expired b");
    await expire(expired);

    const out = await purgeExpiredTombstones(db);

    expect(out.deleted).toBe(1);
    expect(await idsIn(wsA)).toEqual([liveA]);
    expect(await idsIn(wsB)).toEqual([liveB]);
    await actAs(carol, wsB);
    expect(unwrap(await te.restoreEntry(liveB)).description).toBe("live b");
    await actAs(alice, wsA);
    expect(unwrap(await te.restoreEntry(liveA)).description).toBe("live a");
  });

  it("meets the retention bound with a short interval", async () => {
    const { carol, wsB } = await world();
    const token = await deleteAs(carol, wsB, "idle workspace");
    await db.execute(dsql`update time_entry_tombstones set expires_at = now() + interval '300 milliseconds' where id = ${token}`);
    const lines: string[] = [];
    const startedAt = Date.now();
    const purger = startTombstonePurger({ runOnce: () => purgeExpiredTombstones(db), write: (l) => void lines.push(l), app: { version: "t", env: "test" }, intervalMs: 200, bootDelayMs: 0 });
    try {
      let gone = false;
      while (!gone && Date.now() - startedAt < 5_000) {
        await sleep(50);
        gone = (await idsIn(wsB)).length === 0;
      }
      expect(gone).toBe(true);
      expect(Date.now() - startedAt).toBeLessThan(300 + 200 + 1_000);
    } finally {
      purger.stop();
    }
  });
});

describe("each run is bounded", () => {
  it("deletes at most batch x maxBatches per run and reports more", async () => {
    const { carol, wsB } = await world();
    await plantMany(1_200, wsB, carol);

    expect(await purgeExpiredTombstones(db, { batch: 500, maxBatches: 2 })).toEqual({ deleted: 1_000, batches: 2, more: true, skipped: null });
    expect(await idsIn(wsB)).toHaveLength(200);
    expect(await purgeExpiredTombstones(db, { batch: 500, maxBatches: 2 })).toEqual({ deleted: 200, batches: 1, more: false, skipped: null });
    expect(await idsIn(wsB)).toEqual([]);
  });

  it("gives up within the lock timeout when an expired row is locked, and purges it next run", async () => {
    const { carol, wsB } = await world();
    const token = await deleteAs(carol, wsB, "locked");
    await expire(token);
    await holdOpen(`delete from time_entry_tombstones where id = '${token}'`);

    const started = Date.now();
    const err = await purgeExpiredTombstones(db).then(
      () => null,
      (e: unknown) => e,
    );
    expect(pgCode(err)).toBe("55P03");
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(await idsIn(wsB)).toEqual([token]);

    for (const h of holders.splice(0)) {
      await h.unsafe("rollback");
      h.release();
    }
    expect(await purgeExpiredTombstones(db)).toMatchObject({ deleted: 1 });
    expect(await idsIn(wsB)).toEqual([]);
  });

  it("a delete never waits on other expired tombstones", async () => {
    const { alice, wsA } = await world();
    const stale = await deleteAs(alice, wsA, "stale");
    await expire(stale);
    await actAs(alice, wsA);
    const fresh = unwrap(await te.createEntry({ ...span, description: "to delete" }));
    await holdOpen(`delete from time_entry_tombstones where id = '${stale}'`);

    const pending = te.deleteEntry(fresh.id);
    const winner = await Promise.race([pending.then(() => "finished"), sleep(1_000).then(() => "waited")]);

    for (const h of holders.splice(0)) {
      await h.unsafe("rollback");
      h.release();
    }
    await pending.catch(() => {});
    expect(winner).toBe("finished");
  });

  it("a second purger skips while another holds the purge lock", async () => {
    const { carol, wsB } = await world();
    const token = await deleteAs(carol, wsB, "waiting");
    await expire(token);
    await holdOpen(`select pg_try_advisory_xact_lock(${PURGE_LOCK_KEY}::bigint)`);

    expect(await purgeExpiredTombstones(db)).toMatchObject({ deleted: 0, more: false, skipped: "busy" });
    expect(await idsIn(wsB)).toEqual([token]);

    for (const h of holders.splice(0)) {
      await h.unsafe("rollback");
      h.release();
    }
    expect(await purgeExpiredTombstones(db)).toMatchObject({ deleted: 1, skipped: null });
  });
});

describe("the purge needs no more than the app role's grants", () => {
  it("runs as a role with only SELECT, INSERT, DELETE on time_entry_tombstones", async () => {
    const { carol, wsB } = await world();
    const token = await deleteAs(carol, wsB, "least privilege");
    await expire(token);
    const role = `purge_probe_${randomBytes(4).toString("hex")}`;
    const rollback = new Error("rollback the probe role");
    let outcome: Awaited<ReturnType<typeof purgeExpiredTombstones>> | undefined;
    let updateCode: string | undefined;
    let left: number | undefined;

    await expect(
      db.transaction(async (tx) => {
        await tx.execute(dsql.raw(`create role ${role} nologin`));
        await tx.execute(dsql.raw(`grant select, insert, delete on time_entry_tombstones to ${role}`));
        await tx.execute(dsql.raw(`set local role ${role}`));
        updateCode = await tx
          .transaction(async (s) => s.execute(dsql`update time_entry_tombstones set description = 'x'`))
          .then(
            () => undefined,
            (e: unknown) => pgCode(e),
          );
        outcome = await purgeExpiredTombstones(tx);
        left = (await tx.execute(dsql`select 1 from time_entry_tombstones where id = ${token}`)).length;
        throw rollback;
      }),
    ).rejects.toBe(rollback);

    expect(updateCode).toBe("42501");
    expect(outcome).toMatchObject({ deleted: 1, skipped: null });
    expect(left).toBe(0);
    expect(await idsIn(wsB)).toEqual([token]);
    expect((await sql`select 1 from pg_roles where rolname = ${role}`).length).toBe(0);
  });
});
