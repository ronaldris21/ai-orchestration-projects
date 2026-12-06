import { LockBusyError, acquireLock } from "../lib/lock";
import { type StepResult, fail } from "./output";

/**
 * Runs `fn` while holding the named O_EXCL lock, waiting up to `waitMs` for another holder. One hg call at a time per
 * run and session, so two calls never load the same session file and overwrite each other's save.
 */
export async function withSessionLock<T>(name: string, fn: () => Promise<T>, opts: { waitMs?: number; dir?: string } = {}): Promise<T | StepResult> {
  const waitMs = opts.waitMs ?? 60_000;
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const lock = acquireLock(name, { dir: opts.dir });
      try {
        return await fn();
      } finally {
        lock.release();
      }
    } catch (err) {
      if (!(err instanceof LockBusyError)) throw err;
      if (Date.now() > deadline) return fail(`session busy: another hg call has held ${name} for over ${waitMs / 1000}s (pid ${err.holder.pid})`);
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 100));
    }
  }
}
