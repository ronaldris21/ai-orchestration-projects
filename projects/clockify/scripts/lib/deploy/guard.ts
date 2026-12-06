// Stopping a locked deploy or rollback without leaving production half-changed.
//
// A run stops for two reasons: the deploy lock is lost (lock.signal), or the process gets SIGINT/SIGTERM/SIGHUP. Either
// way the order is fixed:
//   1. every running child (docker, pg_dump, pg_restore, playwright) is killed, and we wait until each has exited, so
//      nothing can still be swapping a container behind our back;
//   2. if the run had already changed production, the registered recovery (swap app-prod back) runs and is awaited;
//   3. only then does the run record itself, release the lock and exit.
// A second signal changes nothing: cleanup.ts logs it and the recovery carries on.
import { registerCleanup } from "../cleanup";
import type { Lock } from "../lock";
import { APP, type AppService, imageRef, swapApp, waitHealthy } from "./docker";
import { bindStopSignal, waitForChildren } from "./exec";

export type RunGuard = {
  /** Fires when the lock is lost or a signal arrives. Bound into every child process the run starts. */
  signal: AbortSignal;
  /** Registers what a failure or stop must undo from now on (e.g. once production is touched). */
  onStop: (recovery: () => Promise<void>) => void;
  /** Waits for every child to exit, then runs the recovery once. The failure path and the signal handler share it. */
  recover: () => Promise<void>;
  /** Why the run was stopped from outside, or "" if it was not. */
  stopReason: () => string;
  end: () => void;
};

export function guardRun(lock: Lock, log: (m: string) => void, onInterrupted: () => void): RunGuard {
  const interrupt = new AbortController();
  const signal = AbortSignal.any([lock.signal, interrupt.signal]);
  bindStopSignal(signal);
  let recovery: (() => Promise<void>) | null = null;
  let recovering: Promise<void> | null = null;
  const recover = () =>
    (recovering ??= (async () => {
      await waitForChildren();
      bindStopSignal(null); // the recovery's own commands must run although the run was stopped
      if (recovery) await recovery();
    })());
  const unregister = registerCleanup(async () => {
    log("signal received: stopping running commands, then putting back what this run changed");
    interrupt.abort(new Error("interrupted by signal"));
    await recover();
    onInterrupted();
  });
  return {
    signal,
    onStop: (fn) => {
      recovery = fn;
    },
    recover,
    stopReason: () => (interrupt.signal.aborted ? "interrupted" : lock.signal.aborted ? "deploy lock lost" : ""),
    end: () => {
      unregister();
      bindStopSignal(null);
    },
  };
}

/**
 * Puts `service` back on the `prev` image and waits until it is healthy on it. Always re-applies the swap, because a
 * killed `docker compose up` can leave the container recreated, stopped or missing. Never touches a database.
 */
export async function swapBack(service: AppService, prev: string, log: (m: string) => void, prefix: string): Promise<boolean> {
  if (!prev) {
    log(`no previous ${service} image to swap back to (first deploy); ${service} left as is`);
    return false;
  }
  try {
    await swapApp(service, prev, prefix);
    await waitHealthy(APP[service].url, prev);
    log(`swapped ${service} back to ${imageRef(prev)} (healthy)`);
    return true;
  } catch (err) {
    log(`!! swapping ${service} back to ${imageRef(prev)} FAILED: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}
