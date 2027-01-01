import "server-only";
import type { BillingDeps } from "./sync";
import { failureCode } from "./sync";

// Runs the module's jobs in the app process. Next compiles the start-up code and the routes as separate bundles, so the
// state they share lives on globalThis.

export type Job = { name: string; everyMs: number; firstAfterMs: number; run: () => Promise<void> };

/** For `/api/health`, which anybody can read: numbers only. They are null until the first count, or when nothing counts. */
export type BillingStatus = {
  provider: string;
  /** How long the event that is due longest has waited past its time. Null when none is due. */
  oldestDueSeconds: number | null;
  /** Events given up on after the last try. */
  gaveUpLastDay: number | null;
  /** Events about a subscription that we can't assign to a workspace, or that the provider says doesn't exist. */
  unassignedLastDay: number | null;
};

type State = { status: BillingStatus; worker: { stop(): void } | null };
const STATE = Symbol.for("billing.worker");
const shared = globalThis as typeof globalThis & { [STATE]?: State };
const state = (): State => (shared[STATE] ??= { status: { provider: "off", oldestDueSeconds: null, gaveUpLastDay: null, unassignedLastDay: null }, worker: null });

export const billingStatus = (): BillingStatus => ({ ...state().status });
export const setBillingStatus = (status: Partial<BillingStatus>): void => void Object.assign(state().status, status);

/** One chain of unref'ed timeouts: jobs never overlap, a job that throws is logged and the next one runs. A second start in the same process gets the first worker. */
export function startBillingWorker(jobs: readonly Job[], log: BillingDeps["log"]): { stop(): void } {
  const s = state();
  if (s.worker) return s.worker;
  const plan = jobs.map((job) => ({ job, at: performance.now() + job.firstAfterMs }));
  let pending: ReturnType<typeof setTimeout> | undefined;
  const worker = {
    stop() {
      clearTimeout(pending);
      if (s.worker === worker) s.worker = null;
    },
  };
  const report = (step: string) => (err: unknown) => log({ evt: "billing_failed", step, code: failureCode(err) });
  const schedule = () => {
    const [next] = plan.toSorted((a, b) => a.at - b.at);
    if (!next) return;
    const run = async () => {
      // The start is inside too: a job may throw before it has a promise. A report that fails doesn't stop the chain.
      await Promise.resolve().then(next.job.run).catch(report(next.job.name)).catch(() => {});
      next.at = performance.now() + next.job.everyMs;
      if (s.worker === worker) schedule();
    };
    pending = setTimeout(run, Math.max(0, next.at - performance.now()));
    pending.unref();
  };
  s.worker = worker;
  schedule();
  return worker;
}
