import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeLockSession, never } from "../fake-lock-session";
import { CHECK_BUDGET_MS, HEARTBEAT_MS, type Lock, LockLostError, acquireLockForTest } from "../lock";
import { KILL_GRACE_MS } from "./exec";
import { DEPLOY_SETTLE_MS, type RunGuard, guardRun, notPutBackAdvice } from "./guard";

const handlers = vi.hoisted(() => [] as Array<() => Promise<void> | void>);
vi.mock("../cleanup", () => ({
  registerCleanup: (fn: () => Promise<void> | void) => {
    handlers.push(fn);
    return () => {
      const i = handlers.indexOf(fn);
      if (i >= 0) handlers.splice(i, 1);
    };
  },
}));

const name = () => `test-${randomBytes(4).toString("hex")}`;
const alwaysTrue = () => Promise.resolve(true);

let lines: string[];
const locks: Lock[] = [];
const guards: RunGuard[] = [];

async function take(isHeld: () => Promise<boolean>, opts: { heartbeatMs?: number; checkBudgetMs?: number } = {}) {
  const f = fakeLockSession(isHeld);
  const lock = await acquireLockForTest(name(), { heartbeatMs: HEARTBEAT_MS, checkBudgetMs: CHECK_BUDGET_MS, ...opts }, f.factory);
  locks.push(lock);
  return { lock, f };
}

function guardOf(lock: Lock, settleMs: number): RunGuard {
  const guard = guardRun(lock, (m) => lines.push(m), { settleMs });
  guards.push(guard);
  return guard;
}

// Fake timers move a setImmediate that is scheduled during a tick to the next millisecond, and yieldToIO nests two.
const flush = () => vi.advanceTimersByTimeAsync(10);

const outcome = (p: Promise<unknown>) => p.then(
  () => "resolved" as const,
  (e: unknown) => e,
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "performance"] });
  lines = [];
  handlers.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  while (guards.length) guards.pop()!.end();
  while (locks.length) await locks.pop()!.release();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("guardRun checkpoints", () => {
  it("U10: a checkpoint during an unknown check never lets the step start", async () => {
    const { lock } = await take(() => (performance.now() < 12_000 ? alwaysTrue() : never()), { checkBudgetMs: 1000, heartbeatMs: 100 });
    const guard = guardOf(lock, 12_100);
    const irreversible = vi.fn();
    const result = outcome(guard.checkpoint().then(irreversible));
    let done = false;
    void result.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(12_099);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    const err = (await result) as LockLostError;
    expect(err.kind).toBe("timeout-exhausted");
    expect(irreversible).not.toHaveBeenCalled();
    expect(guard.signal.aborted).toBe(true);
    expect(guard.stopReason()).toBe("deploy lock lost");
  });

  it("G1: an irreversible checkpoint waits until acquisition + the settle bound, then checks the lock", async () => {
    const { lock } = await take(alwaysTrue);
    const asked: number[] = [];
    const spy = vi.spyOn(lock, "assertHeld");
    spy.mockImplementation(async () => void asked.push(performance.now() - lock.acquiredAt));
    const guard = guardOf(lock, DEPLOY_SETTLE_MS);
    const result = outcome(guard.checkpoint());
    let done = false;
    void result.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(31_999);
    expect(done).toBe(false);
    expect(asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(await result).toBe("resolved");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toBeGreaterThanOrEqual(32_000);
    expect(lines.filter((l) => l.includes("waiting"))).toHaveLength(1);
  });

  it("G2: a lost lock during the wait rejects at once with the loss, and no check is made", async () => {
    const { lock, f } = await take(alwaysTrue);
    const spy = vi.spyOn(lock, "assertHeld");
    const guard = guardOf(lock, DEPLOY_SETTLE_MS);
    const result = outcome(guard.checkpoint());
    await vi.advanceTimersByTimeAsync(5000);
    f.made().close();
    const err = (await result) as LockLostError;
    expect(err).toBeInstanceOf(LockLostError);
    expect(err.kind).toBe("connection-closed");
    expect(spy).not.toHaveBeenCalled();
  });

  it("G2: SIGINT during the wait rejects at once with 'interrupted by signal'", async () => {
    const { lock } = await take(alwaysTrue);
    const spy = vi.spyOn(lock, "assertHeld");
    const guard = guardOf(lock, DEPLOY_SETTLE_MS);
    const result = outcome(guard.checkpoint());
    await vi.advanceTimersByTimeAsync(5000);
    void handlers.at(-1)?.();
    const err = (await result) as Error;
    expect(err.message).toBe("interrupted by signal");
    expect(spy).not.toHaveBeenCalled();
    expect(guard.stopReason()).toBe("interrupted");
  });

  it("G3: pre-build and late checkpoints do not wait", async () => {
    const { lock } = await take(alwaysTrue);
    const guard = guardOf(lock, DEPLOY_SETTLE_MS);
    const early = guard.checkpoint("pre-build");
    await flush();
    await expect(early).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(40_000);
    const late = guard.checkpoint();
    await flush();
    await expect(late).resolves.toBeUndefined();
    expect(lines.filter((l) => l.includes("waiting"))).toEqual([]);
  });

  it("G4: a settle bound of 0 does not wait", async () => {
    const { lock } = await take(alwaysTrue);
    const guard = guardOf(lock, 0);
    const result = guard.checkpoint();
    await flush();
    await expect(result).resolves.toBeUndefined();
    expect(lines.filter((l) => l.includes("waiting"))).toEqual([]);
  });

  it("G5: the settle bound is the detection bound plus the child-kill grace", () => {
    expect(DEPLOY_SETTLE_MS).toBe(32_000);
    expect(DEPLOY_SETTLE_MS).toBe(2 * CHECK_BUDGET_MS + HEARTBEAT_MS + KILL_GRACE_MS);
  });
});

describe("what to do when an app could not be put back (CLK-297)", () => {
  it("app-prod: a person names the image it was going back to, never a plain rollback", () => {
    expect(notPutBackAdvice("app-prod", "4a3e4dfab2b9")).toBe("the owner runs, in a terminal: pnpm run pipeline rollback --env production --to 4a3e4dfab2b9");
  });

  it("any other app: deploy again, and no word of a production rollback", () => {
    expect(notPutBackAdvice("app-test", "4a3e4dfab2b9")).toBe("run the deploy again");
  });
});
