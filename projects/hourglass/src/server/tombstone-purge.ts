import "server-only";
import type { AppInfo } from "@/lib/error-log";
import { RETENTION_BOUND_MS } from "@/lib/tombstone-retention";
import type { Db, } from "./workspaces";
import type { Tx } from "./entry-refs";

export { RETENTION_BOUND_MS };
export const PURGE_INTERVAL_MS = 60_000;
export const PURGE_BOOT_DELAY_MS = 1_000;
export const PURGE_BATCH = 500;
export const PURGE_MAX_BATCHES = 10;
export const PURGE_TICK_BUDGET_MS = 20_000;
export const PURGE_LOCK_TIMEOUT_MS = 500;
export const PURGE_TOLERATED_FAILED_TICKS = 3;
export const PURGE_LOCK_KEY = "7526191642780398962";

export type AppDb = Db | Tx;
export type PurgeOutcome = { deleted: number; batches: number; more: boolean; skipped: "busy" | null };
export async function purgeExpiredTombstones(_db?: AppDb, _opts?: { batch?: number; maxBatches?: number; budgetMs?: number }): Promise<PurgeOutcome> {
  return { deleted: 0, batches: 0, more: false, skipped: null };
}

export type PurgeStatus = { lastDrainedAt: string | null; lastFailedAt: string | null };
export function purgeStatus(): PurgeStatus {
  return { lastDrainedAt: null, lastFailedAt: null };
}

export type PurgerDeps = { runOnce: () => Promise<PurgeOutcome>; write: (line: string) => void; app: AppInfo; intervalMs?: number; bootDelayMs?: number; now?: () => Date };
export function startTombstonePurger(_deps: PurgerDeps): { stop(): void } {
  return { stop() {} };
}
