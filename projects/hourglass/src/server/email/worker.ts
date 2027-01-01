import "server-only";
import type { Email } from "./message";
import { type Attempt, claimNext, type EmailDb, failExpired, LEASE_MS, markFailed, markSent, outboxNumbers, purgeSettled, retryLater } from "./outbox";
import type { EmailKeys } from "./seal";
import type { Sender, SendResult } from "./sender";

// Sends what waits in the outbox, one message at a time. No transaction is open while a message is being sent: a claim
// commits at once and leases the row for longer than a send may take. Next compiles the start-up code and the routes as
// separate bundles, so the state they share lives on globalThis.

export type EmailEvent = {
  evt: "email_sent" | "email_retry" | "email_failed" | "email_limited";
  id: string | null;
  kind: string;
  attempts: number;
  code: string | null;
  ms: number;
};
type Transport = "off" | "mailbox" | "http";
export type EmailStatus = { transport: Transport; oldestDueSeconds: number | null; failedLastDay: number | null; lastTickAt: string | null };

type Outgoing = { transport: "mailbox" | "http"; sender: Sender; keys: EmailKeys };
export type WorkerDeps = {
  db: EmailDb;
  via: { transport: "off" } | Outgoing;
  log: (e: EmailEvent) => void;
  /** A tick that failed as a whole, for example because the database is away. The next one runs as usual. */
  failed: (err: unknown) => void;
  /** What the count of once a minute found. */
  counted?: (s: EmailStatus) => void;
  now?: () => number;
  intervalMs?: number;
  sendTimeoutMs?: number;
};

const INTERVAL_MS = 2_000;
const TICK_BUDGET_MS = 20_000;
const SEND_TIMEOUT_MS = 10_000;
const UPKEEP_MS = 60_000;

type State = { status: EmailStatus; upkeepAt: number; worker: { stop(): void } | null };
const STATE = Symbol.for("email.worker");
const shared = globalThis as typeof globalThis & { [STATE]?: State };
const state = (): State =>
  (shared[STATE] ??= { status: { transport: "off", oldestDueSeconds: null, failedLastDay: null, lastTickAt: null }, upkeepAt: -Infinity, worker: null });

/** What the last tick found. The two numbers are at most a minute older than `lastTickAt`. */
export const emailStatus = (): EmailStatus => ({ ...state().status });

/** Only words of our own shape reach a row or the log: a provider's text can repeat the address. */
const ownCode = (code: string) => (/^[a-z0-9-]{1,40}$/.test(code) ? code : "bad-answer");
const ownId = (id: string | null) => (id !== null && /^[\w-]{1,100}$/.test(id) ? id : null);

/** How long a send may take. With a longer limit the lease could end first, and a second worker would send the message too. */
function sendLimit(d: WorkerDeps): number {
  const ms = d.sendTimeoutMs ?? SEND_TIMEOUT_MS;
  if (ms * 2 > LEASE_MS) throw new Error("A send may take at most half the lease of its message.");
  return ms;
}

/** The sender's answer, or ours when it throws or passes the time limit, also when it ignores the signal. */
async function send(sender: Sender, email: Email, id: string, timeoutMs: number): Promise<SendResult> {
  const signal = AbortSignal.timeout(timeoutMs);
  const late = new Promise<SendResult>((resolve) => signal.addEventListener("abort", () => resolve({ ok: false, retry: true, code: "timeout" }), { once: true }));
  const answer = Promise.resolve()
    .then(() => sender(email, { id, signal }))
    .catch((): SendResult => ({ ok: false, retry: true, code: signal.aborted ? "timeout" : "network" }));
  return Promise.race([answer, late]);
}

function unseal(keys: EmailKeys, id: string, sealed: string): Email | null {
  try {
    return keys.open(id, sealed);
  } catch {
    return null;
  }
}

async function deliver(d: WorkerDeps, { sender, keys }: Outgoing, a: Attempt & { sealed: string }): Promise<void> {
  const started = performance.now();
  const email = unseal(keys, a.id, a.sealed);
  const result: SendResult = email ? await send(sender, email, a.id, sendLimit(d)) : { ok: false, retry: false, code: "unreadable" };
  const code = result.ok ? null : ownCode(result.code);
  const [evt, mine] = result.ok
    ? (["email_sent", await markSent(d.db, a, ownId(result.providerId))] as const)
    : result.retry
      ? (["email_retry", await retryLater(d.db, a)] as const)
      : (["email_failed", await markFailed(d.db, a, code ?? "bad-answer")] as const);
  if (mine) d.log({ evt, id: a.id, kind: a.kind, attempts: a.attempts, code, ms: Math.round(performance.now() - started) });
}

/** One round: gives up on what has expired, sends what is due for up to 20 s, and once a minute cleans up and counts. */
export async function runEmailTick(d: WorkerDeps): Promise<void> {
  sendLimit(d);
  const now = d.now ?? Date.now;
  const s = state();
  s.status.transport = d.via.transport;
  for (const a of await failExpired(d.db)) d.log({ evt: "email_failed", ...a, code: "expired", ms: 0 });
  if (d.via.transport !== "off") {
    const started = performance.now();
    while (performance.now() - started < TICK_BUDGET_MS) {
      const claimed = await claimNext(d.db);
      if (!claimed) break;
      await deliver(d, d.via, claimed);
    }
  }
  const at = now();
  if (at - s.upkeepAt >= UPKEEP_MS) {
    await purgeSettled(d.db);
    Object.assign(s.status, await outboxNumbers(d.db));
    s.upkeepAt = at;
    d.counted?.(emailStatus());
  }
  s.status.lastTickAt = new Date(at).toISOString();
}

/** Runs a tick, waits, and runs the next, never two at once. A second start in the same process gets the first worker. */
export function startEmailWorker(d: WorkerDeps): { stop(): void } {
  const s = state();
  if (s.worker) return s.worker;
  sendLimit(d);
  s.status.transport = d.via.transport;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const worker = {
    stop() {
      clearTimeout(pending);
      if (s.worker === worker) s.worker = null;
    },
  };
  const schedule = () => {
    pending = setTimeout(run, d.intervalMs ?? INTERVAL_MS);
    pending.unref();
  };
  const run = async () => {
    await runEmailTick(d).catch(d.failed).catch(() => {}); // a report that fails doesn't stop the worker either
    if (s.worker === worker) schedule();
  };
  s.worker = worker;
  schedule();
  return worker;
}
