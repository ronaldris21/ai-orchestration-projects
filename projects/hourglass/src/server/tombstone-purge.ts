import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { type AppInfo, purgeLine } from "@/lib/error-log";
import { RETENTION_BOUND_MS } from "@/lib/tombstone-retention";
import type { Tx } from "./entry-refs";
import type { Db } from "./workspaces";
// Scheduled purge of expired time_entry_tombstones (CLK-144). A tombstone keeps a deleted entry's text for the undo
// window, so once it expires the row has to go, in every workspace, whether or not that workspace deletes again.
// - One global DELETE, in short batches. Each batch is its own transaction with a 500 ms lock_timeout and an advisory
//   lock, so two app processes on one database take turns and the purge never waits on a row for long.
// - No FOR UPDATE / SKIP LOCKED: a row lock needs UPDATE, and the app role has SELECT, INSERT and DELETE only
//   (tests/integration/tombstone-purge.test.ts runs the purge as exactly that role).
// - Started once per process from instrumentation.ts. State lives on globalThis because Next compiles instrumentation
//   and route handlers as separate bundles, and /api/health reads `lastDrainedAt` from the route bundle.

export { RETENTION_BOUND_MS };
export const PURGE_INTERVAL_MS = 60_000;
export const PURGE_BOOT_DELAY_MS = 1_000;
export const PURGE_BATCH = 500;
export const PURGE_MAX_BATCHES = 10;
export const PURGE_TICK_BUDGET_MS = 20_000;
export const PURGE_LOCK_TIMEOUT_MS = 500;
export const PURGE_TOLERATED_FAILED_TICKS = 3;
/** bigint of "hrglspur": distinct from the migration and seed lock keys. */
export const PURGE_LOCK_KEY = "7526191642780398962";

export type AppDb = Db | Tx;
export type PurgeOutcome = { deleted: number; batches: number; more: boolean; skipped: "busy" | null };
type PurgeOptions = { batch?: number; maxBatches?: number; budgetMs?: number };

/** One short transaction: take the purge lock without waiting, then delete the oldest `batch` expired rows. */
async function purgeBatch(db: AppDb, batch: number): Promise<number | "busy"> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('lock_timeout', ${`${PURGE_LOCK_TIMEOUT_MS}ms`}, true)`);
    const [lock] = await tx.execute<{ ok: boolean }>(sql`select pg_try_advisory_xact_lock(${PURGE_LOCK_KEY}::bigint) as ok`);
    if (!lock?.ok) return "busy";
    const result = await tx.execute(sql`with doomed as materialized (
      select id from time_entry_tombstones where expires_at < now() order by expires_at limit ${batch})
      delete from time_entry_tombstones t using doomed where t.id = doomed.id`);
    return result.count;
  });
}

/**
 * Deletes expired tombstones in every workspace, batch by batch. Stops after `maxBatches`, after `budgetMs`, or at the
 * first batch that is not full. `more` says the last batch was full, so rows may be left. Each batch commits on its own.
 */
export async function purgeExpiredTombstones(db: AppDb = getDb(), opts: PurgeOptions = {}): Promise<PurgeOutcome> {
  const { batch = PURGE_BATCH, maxBatches = PURGE_MAX_BATCHES, budgetMs = PURGE_TICK_BUDGET_MS } = opts;
  const started = Date.now();
  let deleted = 0;
  let batches = 0;
  let last = 0;
  while (batches < maxBatches && Date.now() - started < budgetMs) {
    const got = await purgeBatch(db, batch);
    if (got === "busy") return { deleted, batches, more: false, skipped: "busy" };
    deleted += got;
    batches += 1;
    last = got;
    if (got < batch) break;
  }
  return { deleted, batches, more: last === batch, skipped: null };
}

export type PurgeStatus = { lastDrainedAt: string | null; lastFailedAt: string | null };
type Purger = { status: PurgeStatus; timer: ReturnType<typeof setTimeout> | null; stopped: boolean; booted: boolean; handle: { stop(): void } };

const REGISTRY = Symbol.for("hourglass.tombstonePurge");
const registry = globalThis as typeof globalThis & { [REGISTRY]?: Purger };

/** `lastDrainedAt`: the end of the last tick that left no expired row behind. A tick that hit its cap or skipped does not count. */
export function purgeStatus(): PurgeStatus {
  return { ...(registry[REGISTRY]?.status ?? { lastDrainedAt: null, lastFailedAt: null }) };
}

export type PurgerDeps = {
  runOnce: () => Promise<PurgeOutcome>;
  write: (line: string) => void;
  app: AppInfo;
  intervalMs?: number;
  bootDelayMs?: number;
  now?: () => Date;
};

async function tick(p: Purger, d: PurgerDeps & { now: () => Date }): Promise<void> {
  const started = Date.now();
  let outcome: PurgeOutcome | null = null;
  let err: unknown = null;
  try {
    outcome = await d.runOnce();
  } catch (e) {
    err = e ?? new Error("purge failed");
  }
  const at = d.now();
  const ms = Date.now() - started;
  if (outcome === null) {
    p.status.lastFailedAt = at.toISOString();
    d.write(purgeLine({ outcome: null, err, ms, now: at, app: d.app }));
    return;
  }
  const drained = !outcome.more && outcome.skipped === null;
  if (drained) p.status.lastDrainedAt = at.toISOString();
  if (outcome.deleted > 0 || outcome.more || (drained && !p.booted)) {
    p.booted = true;
    d.write(purgeLine({ outcome, err: null, ms, now: at, app: d.app }));
  }
}

/**
 * Runs `runOnce` after `bootDelayMs`, then every `intervalMs` measured from the start of each tick, never overlapping.
 * A failing tick is logged and the schedule goes on. Idempotent per process: when a purger is already registered this
 * returns its handle and starts nothing, and `stop()` removes the registration so a later start runs a new one.
 */
export function startTombstonePurger(deps: PurgerDeps): { stop(): void } {
  const existing = registry[REGISTRY];
  if (existing) return existing.handle;
  const d = { ...deps, now: deps.now ?? (() => new Date()) };
  const intervalMs = deps.intervalMs ?? PURGE_INTERVAL_MS;
  const p: Purger = {
    status: { lastDrainedAt: null, lastFailedAt: null },
    timer: null,
    stopped: false,
    booted: false,
    handle: {
      stop() {
        p.stopped = true;
        if (p.timer) clearTimeout(p.timer);
        p.timer = null;
        if (registry[REGISTRY] === p) delete registry[REGISTRY];
      },
    },
  };
  const schedule = (delayMs: number) => {
    p.timer = setTimeout(run, delayMs);
    p.timer.unref();
  };
  const run = async () => {
    const started = Date.now();
    p.timer = null;
    try {
      await tick(p, d);
    } catch {
      // writing the line failed: the schedule still goes on
    }
    if (!p.stopped) schedule(Math.max(0, intervalMs - (Date.now() - started)));
  };
  registry[REGISTRY] = p;
  schedule(deps.bootDelayMs ?? PURGE_BOOT_DELAY_MS);
  return p.handle;
}
