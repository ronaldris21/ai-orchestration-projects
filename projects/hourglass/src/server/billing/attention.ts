import "server-only";
import type { InboxNumbers } from "./inbox";
import { type BillingDeps, failureCode } from "./sync";

// Whether a person has to look at billing. The public health answer says only that; the counts go to the log.

/** The inbox is worked off every 30 s, and a retry gets a new time. So an event this late means that nobody works it off. */
const LATE_SECONDS = 15 * 60;
/** The numbers are read every minute. After this long without them nobody knows. */
const UNKNOWN_AFTER_MS = 10 * 60_000;
const REPEAT_MS = 60 * 60_000;

/** `countedAt` is null while nobody counts: billing is off. `loggedAt` is null while all is right. */
type State = { ok: boolean; countedAt: number | null; loggedAt: number | null };
// On globalThis, because the job and the health route are in separate bundles.
const STATE = Symbol.for("billing.attention");
const shared = globalThis as typeof globalThis & { [STATE]?: State };
const state = (): State => (shared[STATE] ??= { ok: true, countedAt: null, loggedAt: null });

/** Called at the start, when there is a provider: `started` is false when the jobs could not be started. */
export const watchBilling = (started: boolean): void => void Object.assign(state(), { ok: started, countedAt: performance.now() });

/** For `/api/health`, which anybody can read: whether billing is all right, and nothing else. */
export function billingHealth(): { ok: boolean } {
  const { ok, countedAt } = state();
  return { ok: ok && (countedAt === null || performance.now() - countedAt < UNKNOWN_AFTER_MS) };
}

const isWrong = (n: InboxNumbers): boolean => n.gaveUpLastDay > 0 || n.unassignedLastDay > 0 || (n.oldestDueSeconds ?? 0) > LATE_SECONDS;

/** Reads the numbers. Logs `billing_attention` when things turn wrong, then once an hour while they stay wrong. Throws what the reading throws. */
export async function checkInbox(read: () => Promise<InboxNumbers>, log: BillingDeps["log"]): Promise<void> {
  const result = await read().then((numbers) => ({ numbers }), (error: unknown) => ({ error }));
  const failed = "error" in result;
  const s = state();
  const now = performance.now();
  s.countedAt = now;
  s.ok = !failed && !isWrong(result.numbers);
  if (s.ok) s.loggedAt = null;
  else if (s.loggedAt === null || now - s.loggedAt >= REPEAT_MS) {
    s.loggedAt = now;
    log({ evt: "billing_attention", ...(failed ? { code: failureCode(result.error) } : result.numbers) });
  }
  if (failed) throw result.error;
}
