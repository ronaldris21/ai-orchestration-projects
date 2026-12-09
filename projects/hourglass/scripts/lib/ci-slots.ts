// Machine-wide CI slots (CLK-92): `pnpm pipeline ci` holds one of N Postgres session advisory locks (`ci-slot-<k>`) on
// the testing server for the whole run, so a third parallel run waits instead of starving the Docker VM. A waiter holds
// no connection between polls, and takes its turn from the queue in ci-queue.ts (CLK-166). A slot is freed by Postgres
// when its holder's session ends, so a crash leaves nothing stale.
import { join } from "node:path";
import { git, sharedProjectDir } from "./cd/exec";
import { type Priority, joinQueue, leaveQueue, liveTickets, parsePriority, queuePosition, ticketAhead } from "./ci-queue";
import { readCiSlots } from "./ci-slots-config";
import { registerCleanup } from "./cleanup";
import { maskSecrets } from "./env";
import { LockBusyError, acquireLock } from "./lock";
import { HOST } from "./proc";

export { DEFAULT_CI_SLOTS, MAX_CI_SLOTS, ciWorkers, parseCiSlots, readCiSlots } from "./ci-slots-config";

export const CI_SLOT_PREFIX = "ci-slot-";
/** The `setInterval` maximum: no heartbeat check ever runs, so a slow answer under load cannot free a held slot. */
export const SLOT_LOCK_OPTS = { heartbeatMs: 2 ** 31 - 1 } as const;
/**
 * docs/operations.md "CI slots" → "Connection budget": `runPeak` is the largest db-test client-backend count of one full run
 * with other runs' connections subtracted and the fixed 20 removed, over every stage (23 in test:integration on 2026-12-09,
 * after CLK-127 capped each vitest worker's pool at 3; it was 30 by the same method before). `fixedOthers` = app-test pool 10
 * + cd loop 1 + idle MCP sessions 9 + one slot lock 1.
 */
export const MEASURED = { maxConnections: 100, runPeak: 23, fixedOthers: 21 } as const;

type Measured = { maxConnections: number; runPeak: number; fixedOthers: number };

export const ciSlotsLimit = (m: Measured = MEASURED): number => Math.max(1, Math.floor((m.maxConnections - m.fixedOthers) / m.runPeak));
export const steadyMargin = (m: Measured = MEASURED): number => m.maxConnections - m.fixedOthers - m.runPeak;

export const slotLockName = (prefix: string, k: number): string => `${prefix}${k}`;

export const backoffMs = (attempt: number, rand: () => number = Math.random): number =>
  Math.min(2000 * 1.5 ** attempt, 10_000) * (0.5 + rand() / 2);

export type CiSlot = { index: number; total: number; release: () => Promise<void> };
export type TicketInfo = { host: string; branch: string; sha: string };
export type SlotOpts = {
  slots?: number;
  prefix?: string;
  log?: (message: string) => void;
  tryAcquire?: typeof acquireLock;
  backoff?: (attempt: number) => number;
  sleep?: (ms: number) => Promise<void>;
  /** The queue folder (default: `.ai-setup/.state/ci-queue` in the main checkout, shared by every worktree). */
  queueDir?: string;
  /** Default: `CI_PRIORITY`, which is `release`, `base-round` or unset (normal). */
  priority?: Priority;
  pid?: number;
  pidAlive?: (pid: number) => boolean;
  now?: () => number;
  info?: () => TicketInfo;
};

const OTHER_ERRORS_BEFORE_GIVING_UP = 5;
const REPEAT_LOG_MS = 60_000;

const isBusy = (err: unknown): boolean => err instanceof LockBusyError || (err as { code?: string } | null)?.code === "53300";

const holderLabel = (err: unknown): string => {
  const holder = err instanceof LockBusyError ? err.holder : null;
  if (!holder) return "another run";
  return `${/pid=\d+@\S+/.exec(holder.applicationName)?.[0] ?? "an unnamed session"} since ${holder.since}`;
};

const defaultQueueDir = (): string => join(sharedProjectDir(), ".ai-setup", ".state", "ci-queue");

function defaultInfo(): TicketInfo {
  const read = (args: string[]) => {
    try {
      return git(args);
    } catch {
      return "unknown";
    }
  };
  return { host: HOST, branch: read(["rev-parse", "--abbrev-ref", "HEAD"]), sha: read(["rev-parse", "HEAD"]) };
}

type Place = { position: number; total: number; ahead: string };
type Line = { position: () => Place; label: string; leave: () => void };

/** Takes a ticket and returns this waiter's view of the line. A ticket someone deleted is written again with its old arrival time. */
function enterQueue(opts: SlotOpts, priority: Priority): Line {
  const dir = opts.queueDir ?? defaultQueueDir();
  const info = (opts.info ?? defaultInfo)();
  const env = { host: info.host, now: opts.now ?? Date.now, pidAlive: opts.pidAlive };
  const input = { priority, pid: opts.pid ?? process.pid, at: env.now(), ...info };
  let ticket = joinQueue(dir, input);
  const position = () => {
    let live = liveTickets(dir, env);
    if (!live.some((t) => t.name === ticket.name)) {
      ticket = joinQueue(dir, input);
      live = liveTickets(dir, env);
    }
    const place = queuePosition(live, ticket.name) ?? { position: 1, total: live.length + 1 };
    const next = ticketAhead(live, ticket.name);
    return { ...place, ahead: next ? `pid ${next.pid} (${next.branch ?? "unknown branch"})` : "" };
  };
  return { position, label: priority, leave: () => leaveQueue(dir, ticket.name) };
}

/**
 * Takes the first free slot, in line: only the waiter at the front of the queue (release, then base-round, then normal,
 * each in arrival order) tries the locks, and it waits (with jittered backoff, holding no connection) while all N are busy.
 */
export async function acquireCiSlot(opts: SlotOpts = {}): Promise<CiSlot> {
  const line = enterQueue(opts, opts.priority ?? parsePriority(process.env.CI_PRIORITY));
  const unregister = registerCleanup(line.leave);
  try {
    return await takeSlot(opts, line);
  } finally {
    unregister();
    line.leave();
  }
}

async function takeSlot(opts: SlotOpts, line: Line): Promise<CiSlot> {
  const total = opts.slots ?? readCiSlots();
  const prefix = opts.prefix ?? CI_SLOT_PREFIX;
  const tryAcquire = opts.tryAcquire ?? acquireLock;
  const log = opts.log ?? ((m: string) => console.log(m));
  const backoff = opts.backoff ?? backoffMs;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let attempt = 0;
  let otherErrors = 0;
  let lastLogged = 0;
  let lastPosition = 0;
  for (;;) {
    const { position, total: waiting, ahead } = line.position();
    const holders: string[] = [];
    for (let k = 0; position === 1 && k < total; k++) {
      try {
        const lock = await tryAcquire(slotLockName(prefix, k), SLOT_LOCK_OPTS);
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
    const cause = position > 1 ? `runs ahead of you hold or wait for the slots, next ahead: ${ahead}` : `all ${total} busy, held by ${holders.join(", ")}`;
    const due = lastLogged === 0 || position !== lastPosition || Date.now() - lastLogged >= REPEAT_LOG_MS;
    if ((position > 1 || holders.length > 0) && due) {
      lastLogged = Date.now();
      lastPosition = position;
      log(`waiting for a CI slot, queue position ${position} of ${waiting} (${line.label}): ${cause}`);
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
