// Stopping a locked deploy or rollback without leaving production half-changed.
//
// A run stops for two reasons: the deploy lock is lost (lock.signal), or the process gets SIGINT/SIGTERM/SIGHUP.
// - The stop is sticky. Once requested, it stays requested, and every child started outside a recovery is refused.
// - Running children (docker, pg_dump, pg_restore, playwright) are killed at once. In-process work that can't be
//   killed, like a migration inside its transaction, finishes or rolls back on its own.
// - No new irreversible step starts: the run calls `checkpoint()` (signal + lock.assertHeld()) right before each one.
//   An irreversible checkpoint also waits until `settleMs` after the lock was acquired, so an earlier holder that
//   silently lost the deploy lock has noticed (DETECT_BOUND_MS) and killed its children (KILL_GRACE_MS) first.
// - The run's own failure path is the only place that puts things back, inside inRecovery(). The signal handler
//   just requests the stop, then waits until the run has wound down (recovered, recorded) and no child is in flight.
//   Only after that do the remaining cleanups release the lock and the process exits non-zero.
// A second signal only logs (cleanup.ts). SIGKILL is the only way to skip the wind-down.
import { registerCleanup } from "../cleanup";
import { DETECT_BOUND_MS, type Lock } from "../lock";
import { type AppTarget, imageRef, swapApp, swapFailureHint, waitHealthyAll } from "./docker";
import { rollbackCommand } from "./history";
import { KILL_GRACE_MS, bindStopSignal, inRecovery, waitForChildren } from "./exec";

/** Every `deploy` lock holder uses the default lock options (tests/unit/no-real-deploy-lock.test.ts, N3), so this bound fits every pair of holders. */
export const DEPLOY_SETTLE_MS = DETECT_BOUND_MS + KILL_GRACE_MS;

/** `pre-build`: nothing irreversible follows before the next checkpoint, so it does not wait for the settle point. */
export type CheckpointKind = "pre-build" | "irreversible";

export type RunGuard = {
  /** Fires when the lock is lost or a signal arrives. Bound into every child process the run starts. */
  signal: AbortSignal;
  /** Call right before every irreversible step: throws if the run was stopped or the lock is no longer ours. */
  checkpoint: (kind?: CheckpointKind) => Promise<void>;
  /** Waits until no child is in flight, then runs `fn` as a recovery (its commands run despite the stop). */
  recover: (fn: () => Promise<void>) => Promise<void>;
  /** Why the run was stopped from outside, or "" if it was not. */
  stopReason: () => string;
  /** The run has wound down (after its recovery and record): lets the signal handler finish. */
  end: () => void;
};

export function guardRun(lock: Lock, log: (m: string) => void, opts: { settleMs: number }): RunGuard {
  const interrupt = new AbortController();
  const signal = AbortSignal.any([lock.signal, interrupt.signal]);
  bindStopSignal(signal);
  let markDone!: () => void;
  const done = new Promise<void>((r) => (markDone = r));
  const unregister = registerCleanup(async () => {
    log("signal received: stopping. Running commands are killed, nothing new starts, and anything already changed is put back before the lock is released");
    interrupt.abort(new Error("interrupted by signal"));
    await done;
    await waitForChildren();
  });
  let announced = false;
  const settle = async () => {
    const wait = lock.acquiredAt + opts.settleMs - performance.now();
    if (wait <= 0) return;
    if (!announced) {
      announced = true;
      log(`waiting ${Math.ceil(wait / 1000)}s so an earlier holder that lost the deploy lock has stopped`);
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, wait);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  };
  return {
    signal,
    checkpoint: async (kind = "irreversible") => {
      signal.throwIfAborted();
      if (kind === "irreversible") await settle();
      await lock.assertHeld();
      signal.throwIfAborted();
    },
    recover: (fn) =>
      inRecovery(async () => {
        await waitForChildren();
        await fn();
        await waitForChildren();
      }),
    stopReason: () => (interrupt.signal.aborted ? "interrupted" : lock.signal.aborted ? "deploy lock lost" : ""),
    end: () => {
      markDone();
      if (!signal.aborted) unregister();
    },
  };
}

/** A plain rollback would go one version further back than `prev` (CLK-297). */
export const notPutBackAdvice = (app: string, prev: string) => (app === "app-prod" ? `the owner runs, in a terminal: ${rollbackCommand(prev)}` : "run the deploy again");

/**
 * Puts `service` back on the `prev` image and waits until it is healthy on it. Always re-applies the swap, because a
 * killed `docker compose up` can leave the container recreated, stopped or missing. Never touches a database.
 */
export async function swapBack(target: AppTarget, prev: string, log: (m: string) => void, prefix: string): Promise<boolean> {
  if (!prev) {
    log(`no previous ${target.name} image to swap back to (first deploy); ${target.name} left as is`);
    return false;
  }
  try {
    await swapApp(target, prev, prefix);
    await waitHealthyAll(target, prev);
    log(`swapped ${target.name} back to ${imageRef(prev)} (healthy)`);
    return true;
  } catch (err) {
    const hint = swapFailureHint(err, Number(new URL(target.url).port));
    const down = hint ? `${hint}: ${target.name} stays down until the port is freed. ` : "";
    log(`!! swapping ${target.name} back to ${imageRef(prev)} FAILED: ${down}${err instanceof Error ? err.message : String(err)}`);
    log(`!! next: ${notPutBackAdvice(target.name, prev)}`);
    return false;
  }
}
