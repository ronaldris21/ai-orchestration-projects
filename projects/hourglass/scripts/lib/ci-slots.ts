// Machine-wide CI slots (CLK-92): `pnpm pipeline ci` holds one of N Postgres session advisory locks (`ci-slot-<k>`) on
// the testing server for the whole run, so a third parallel run waits instead of starving the Docker VM. A waiter holds
// no connection between polls. A slot is freed by Postgres when its holder's session ends, so a crash leaves nothing stale.
import { readCiSlots } from "./ci-slots-config";
import { maskSecrets } from "./env";
import { LockBusyError, acquireLock } from "./lock";

export { DEFAULT_CI_SLOTS, MAX_CI_SLOTS, ciWorkers, parseCiSlots, readCiSlots } from "./ci-slots-config";

export const CI_SLOT_PREFIX = "ci-slot-";
/** The `setInterval` maximum: no heartbeat check ever runs, so a slow answer under load cannot free a held slot. */
export const SLOT_LOCK_OPTS = { heartbeatMs: 2 ** 31 - 1 } as const;
/**
 * Step 0 (docs/operations.md "CI slots"): `runPeak` is the largest client-backend count of one full run minus the quiet
 * baseline, over every stage (44 in test:integration on 2026-12-07). `fixedOthers` = app-test pool 10 + cd loop 1 + idle
 * MCP sessions 9 + one slot lock 1.
 */
export const MEASURED = { maxConnections: 100, runPeak: 44, fixedOthers: 21 } as const;

type Measured = { maxConnections: number; runPeak: number; fixedOthers: number };

export const ciSlotsLimit = (m: Measured = MEASURED): number => Math.max(1, Math.floor((m.maxConnections - m.fixedOthers) / m.runPeak));
export const steadyMargin = (m: Measured = MEASURED): number => m.maxConnections - m.fixedOthers - m.runPeak;

export const slotLockName = (prefix: string, k: number): string => `${prefix}${k}`;

export const backoffMs = (attempt: number, rand: () => number = Math.random): number =>
  Math.min(2000 * 1.5 ** attempt, 10_000) * (0.5 + rand() / 2);

export type CiSlot = { index: number; total: number; release: () => Promise<void> };
export type SlotOpts = {
  slots?: number;
  prefix?: string;
  url?: string;
  log?: (message: string) => void;
  tryAcquire?: typeof acquireLock;
  backoff?: (attempt: number) => number;
  sleep?: (ms: number) => Promise<void>;
};

const OTHER_ERRORS_BEFORE_GIVING_UP = 5;
const REPEAT_LOG_MS = 60_000;

const isBusy = (err: unknown): boolean => err instanceof LockBusyError || (err as { code?: string } | null)?.code === "53300";

const holderLabel = (err: unknown): string => {
  const holder = err instanceof LockBusyError ? err.holder : null;
  if (!holder) return "another run";
  return `${/pid=\d+@\S+/.exec(holder.applicationName)?.[0] ?? "an unnamed session"} since ${holder.since}`;
};

/** Takes the first free slot, waiting (with jittered backoff, holding no connection) while all N are busy. */
export async function acquireCiSlot(opts: SlotOpts = {}): Promise<CiSlot> {
  const total = opts.slots ?? readCiSlots();
  const prefix = opts.prefix ?? CI_SLOT_PREFIX;
  const tryAcquire = opts.tryAcquire ?? acquireLock;
  const log = opts.log ?? ((m: string) => console.log(m));
  const backoff = opts.backoff ?? backoffMs;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const lockOpts = opts.url ? { ...SLOT_LOCK_OPTS, url: opts.url } : { ...SLOT_LOCK_OPTS };
  let attempt = 0;
  let otherErrors = 0;
  let lastLogged = 0;
  for (;;) {
    const holders: string[] = [];
    for (let k = 0; k < total; k++) {
      try {
        const lock = await tryAcquire(slotLockName(prefix, k), lockOpts);
        if (attempt > 0) log(`ci slot ${k + 1}/${total} acquired after waiting`);
        return { index: k, total, release: () => lock.release() };
      } catch (err) {
        if (isBusy(err)) {
          otherErrors = 0;
          holders.push(holderLabel(err));
          continue;
        }
        if (++otherErrors > OTHER_ERRORS_BEFORE_GIVING_UP) throw new Error(maskSecrets(`could not take a CI slot: ${err instanceof Error ? err.message : String(err)}`));
      }
    }
    if (attempt === 0 || Date.now() - lastLogged >= REPEAT_LOG_MS) {
      lastLogged = Date.now();
      log(`waiting for a CI slot (all ${total} busy; held by ${holders.join(", ") || "unknown"})`);
    }
    await sleep(backoff(attempt++));
  }
}

export async function withCiSlot<T>(fn: () => Promise<T>, opts?: SlotOpts): Promise<T> {
  const slot = await acquireCiSlot(opts);
  try {
    return await fn();
  } finally {
    await slot.release().catch(() => {});
  }
}
