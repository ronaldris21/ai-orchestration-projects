// `pnpm pipeline cd` keeps running when it loses the cd lock (CLK-233). lock.ts stays strict: losing a Lock stops its
// holder. This file is the holder's side: it waits with jittered exponential backoff and takes the lock again, and stops
// only when another live cd loop owns it. No I/O here: the lock, the sleeps and the cycle are injected (retake.test.ts).
import { type Lock, type LockHolder, LockBusyError } from "../lock";

export const RETAKE_BASE_MS = 1_000;
export const RETAKE_CAP_MS = 30_000;
/** Tags in the lock session's `application_name`: the loop, and a one-shot run (`--once`, `deploy-dev`). */
export const LOOP_TAG = "loop";
export const ONCE_TAG = "once";
const ONCE_PREFIX = `hglock cd ${ONCE_TAG} pid=`;

/** Equal jitter: min(1 s * 2^attempt, 30 s) * (0.5 + rand / 2). Attempt 0 waits 0.5 to 1 s; the cap waits 15 to 30 s. */
export const retakeBackoffMs = (attempt: number, rand: () => number = Math.random): number =>
  Math.min(RETAKE_BASE_MS * 2 ** attempt, RETAKE_CAP_MS) * (0.5 + rand() / 2);

export type HolderKind = "free" | "self-stale" | "one-shot" | "other-live";

/**
 * Who holds a lock that refused us. Our own session that Postgres has not reaped yet, and a one-shot run that releases
 * within one deploy, are waited out. Anything else (another loop, an untagged or unnamed session) is another live holder.
 */
export function classifyHolder(holder: LockHolder | null, selfName: string): HolderKind {
  if (!holder) return "free";
  if (holder.applicationName === selfName) return "self-stale";
  if (holder.applicationName.startsWith(ONCE_PREFIX)) return "one-shot";
  return "other-live";
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export type RetakeDeps = {
  tryAcquire: () => Promise<Lock>;
  /** This loop's own `application_name`. */
  selfName: string;
  sleep: (ms: number) => Promise<void>;
  backoff?: (attempt: number) => number;
  log: (msg: string) => void;
};

/**
 * Tries until it holds the lock, or another live holder owns it. `afterLoss`: sleep backoff(0) before the first try, so
 * Postgres has usually released our old session. Every retry is logged with its reason; there is no cap on attempts.
 */
export async function takeCdLock(deps: RetakeDeps, afterLoss: boolean): Promise<{ lock: Lock; tries: number } | { holder: LockHolder }> {
  const backoff = deps.backoff ?? retakeBackoffMs;
  let step = 0;
  let tries = 0;
  if (afterLoss) await deps.sleep(backoff(step++));
  for (;;) {
    tries++;
    let reason: string;
    try {
      return { lock: await deps.tryAcquire(), tries };
    } catch (err) {
      if (err instanceof LockBusyError) {
        const kind = classifyHolder(err.holder, deps.selfName);
        if (kind === "other-live" && err.holder) return { holder: err.holder };
        reason =
          kind === "self-stale" ? "our previous session still holds it" : kind === "one-shot" ? `a one-shot run holds it (${err.holder?.applicationName})` : "it was released meanwhile";
      } else reason = message(err);
    }
    const ms = backoff(step++);
    deps.log(`cd lock: retry ${tries} in ${seconds(ms)}: ${reason}`);
    await deps.sleep(ms);
  }
}

/** Resolves after `ms`, or at once when `signal` aborts. */
export function waitOrAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

export type LoopDeps = RetakeDeps & {
  cycle: (lock: Lock) => Promise<void>;
  intervalMs: number;
  /** Logged each time the loop first takes the lock; after a loss the retake line is logged instead. */
  startedMessage: string;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  onHeld?: (lock: Lock) => void;
  onLost?: () => void;
};

/** The loop. Resolves only when another live holder owns the cd lock, with that holder. */
export async function runCdLoop(deps: LoopDeps): Promise<LockHolder> {
  const wait = deps.wait ?? waitOrAbort;
  let afterLoss = false;
  for (;;) {
    const got = await takeCdLock(deps, afterLoss);
    if ("holder" in got) return got.holder;
    const { lock } = got;
    deps.onHeld?.(lock);
    deps.log(afterLoss ? `cd lock retaken after ${got.tries} ${got.tries === 1 ? "try" : "tries"}; running a pass now` : deps.startedMessage);
    try {
      while (!lock.signal.aborted) {
        try {
          await deps.cycle(lock);
        } catch (err) {
          deps.log(`cycle failed, next one in ${deps.intervalMs / 1000}s: ${message(err)}`);
        }
        if (lock.signal.aborted) break;
        await wait(deps.intervalMs, lock.signal);
      }
    } finally {
      deps.onLost?.();
      await lock.release();
    }
    deps.log(`cd lock lost: ${message(lock.signal.reason)}; retaking with backoff`);
    afterLoss = true;
  }
}

/** Runs `fn` up to `attempts` times, logging each failure and its reason, and throws the last error. */
export async function retrying<T>(
  what: string,
  fn: () => Promise<T>,
  o: { attempts: number; sleep: (ms: number) => Promise<void>; log: (m: string) => void; backoff?: (attempt: number) => number },
): Promise<T> {
  const backoff = o.backoff ?? retakeBackoffMs;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= o.attempts) throw err;
      const ms = backoff(attempt - 1);
      o.log(`${what} failed (try ${attempt}/${o.attempts}): ${message(err)}; retrying in ${seconds(ms)}`);
      await o.sleep(ms);
    }
  }
}
