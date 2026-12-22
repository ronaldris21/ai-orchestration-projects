import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { after, fakeLockSession, never } from "../fake-lock-session";
import { type Lock, type LockHolder, LockBusyError, LockLostError, acquireLockForTest } from "../lock";
import { type CdRecord, type CycleDeps, runCycle } from "./plan";
import { RETAKE_CAP_MS, classifyHolder, retakeBackoffMs, retrying, runCdLoop, takeCdLock, waitOrAbort } from "./retake";

const hex = () => randomBytes(4).toString("hex");
const SELF = "hglock cd loop pid=100@h";
const holderOf = (applicationName: string): LockHolder => ({ backendPid: 7, applicationName, since: "2026-12-22T00:00:00.000Z" });
const OTHER_LOOP = holderOf("hglock cd loop pid=999@h");
const busy = (holder: LockHolder | null) => new LockBusyError("cd", holder);
const stepped = (n: number) => (n + 1) * 1000;

type Fake = { lock: Lock; lose: () => void; release: ReturnType<typeof vi.fn> };
function fakeLock(label: string): Fake {
  const controller = new AbortController();
  const release = vi.fn(async () => {});
  const name = `cd-test-${hex()}-${label}`;
  const lock: Lock = { name, signal: controller.signal, assertHeld: async () => {}, release, acquiredAt: 0 };
  return { lock, release, lose: () => controller.abort(new LockLostError(name, "connection-closed", "the holding connection closed")) };
}

type Step = () => Promise<Lock>;
const script = (steps: Step[]) => () => {
  const next = steps.shift();
  if (!next) throw new Error("tryAcquire called more often than scripted");
  return next();
};
const gives = (f: Fake): Step => async () => f.lock;
const throws = (err: Error): Step => async () => {
  throw err;
};

function harness(steps: Step[], over: Partial<Parameters<typeof runCdLoop>[0]> = {}) {
  const sleeps: number[] = [];
  const logs: string[] = [];
  const events: string[] = [];
  const deps = {
    tryAcquire: script(steps),
    selfName: SELF,
    sleep: async (ms: number) => void sleeps.push(ms),
    backoff: stepped,
    log: (m: string) => void logs.push(m),
    intervalMs: 60_000,
    startedMessage: "continuous deploy started",
    cycle: async () => {},
    onHeld: () => void events.push("held"),
    onLost: () => void events.push("lost"),
    ...over,
  };
  return { deps, sleeps, logs, events };
}

describe("retakeBackoffMs", () => {
  it("T1: equal jitter around 1 s doubling, capped at 30 s", () => {
    expect([0, 1, 2, 3].map((n) => retakeBackoffMs(n, () => 0))).toEqual([500, 1000, 2000, 4000]);
    expect([0, 1, 2, 3].map((n) => retakeBackoffMs(n, () => 1))).toEqual([1000, 2000, 4000, 8000]);
    expect(retakeBackoffMs(5, () => 1)).toBe(RETAKE_CAP_MS);
    expect(retakeBackoffMs(5, () => 0)).toBe(RETAKE_CAP_MS / 2);
    for (const n of [6, 20, 1000]) expect(retakeBackoffMs(n, () => 0.999999)).toBeLessThanOrEqual(RETAKE_CAP_MS);
  });
});

describe("classifyHolder", () => {
  it("T3: tells a free lock, our own stale session, a one-shot run and another live holder apart", () => {
    expect(classifyHolder(null, SELF)).toBe("free");
    expect(classifyHolder(holderOf(SELF), SELF)).toBe("self-stale");
    expect(classifyHolder(holderOf("hglock cd once pid=5@h"), SELF)).toBe("one-shot");
    expect(classifyHolder(holderOf("hglock cd loop pid=6@h"), SELF)).toBe("other-live");
    expect(classifyHolder(holderOf("hglock cd pid=7@h"), SELF)).toBe("other-live");
    expect(classifyHolder(holderOf(""), SELF)).toBe("other-live");
  });
});

describe("runCdLoop", () => {
  it("T3: another live loop holds the lock at start: resolves with that holder and never runs a cycle", async () => {
    const cycle = vi.fn(async () => {});
    const h = harness([throws(busy(OTHER_LOOP))], { cycle });
    await expect(runCdLoop(h.deps)).resolves.toEqual(OTHER_LOOP);
    expect(cycle).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("T2: after a loss it retakes with backoff, retries a network error with its reason, and returns the live holder", async () => {
    const a = fakeLock("a");
    const b = fakeLock("b");
    const ran: Lock[] = [];
    const h = harness([gives(a), throws(new Error("connect ECONNREFUSED")), gives(b), throws(busy(OTHER_LOOP))], {
      cycle: async (lock) => {
        ran.push(lock);
        (lock === a.lock ? a : b).lose();
      },
    });
    await expect(runCdLoop(h.deps)).resolves.toEqual(OTHER_LOOP);
    expect(ran).toEqual([a.lock, b.lock]);
    expect(h.sleeps).toEqual([stepped(0), stepped(1), stepped(0)]);
    expect(h.logs.some((l) => /retry 1 in 2\.0s: .*ECONNREFUSED/.test(l))).toBe(true);
    expect(h.logs.some((l) => /cd lock lost: .*connection-closed.*retaking with backoff/.test(l))).toBe(true);
    expect(h.logs.some((l) => /retaken after 2 tries/.test(l))).toBe(true);
    expect(h.events).toEqual(["held", "lost", "held", "lost"]);
    expect(a.release).toHaveBeenCalledTimes(1);
    expect(b.release).toHaveBeenCalledTimes(1);
  });

  it("T2: the first start does not sleep, and a start-up failure backs off from the first step", async () => {
    const a = fakeLock("a");
    const h = harness([throws(new Error("getaddrinfo ENOTFOUND db")), gives(a), throws(busy(OTHER_LOOP))], { cycle: async () => a.lose() });
    await runCdLoop(h.deps);
    expect(h.sleeps).toEqual([stepped(0), stepped(0)]);
    expect(h.logs.some((l) => l.includes("continuous deploy started"))).toBe(true);
  });

  it("a cycle that throws is logged and does not stop the loop", async () => {
    const a = fakeLock("a");
    let passes = 0;
    const h = harness([gives(a), throws(busy(OTHER_LOOP))], {
      cycle: async () => {
        if (++passes === 1) throw new Error("fetch exploded");
        a.lose();
      },
      wait: async () => {},
    });
    await runCdLoop(h.deps);
    expect(passes).toBe(2);
    expect(h.logs).toContain("cycle failed, next one in 60s: fetch exploded");
  });
});

describe("takeCdLock", () => {
  it("T4: our own stale session and a one-shot run are waited out, not treated as another loop", async () => {
    const a = fakeLock("a");
    const h = harness([throws(busy(holderOf(SELF))), throws(busy(holderOf("hglock cd once pid=5@h"))), throws(busy(null)), gives(a)]);
    const got = await takeCdLock(h.deps, false);
    expect(got).toMatchObject({ lock: a.lock });
    expect(h.sleeps).toEqual([stepped(0), stepped(1), stepped(2)]);
    expect(h.logs[0]).toMatch(/our previous session still holds it/);
    expect(h.logs[1]).toMatch(/a one-shot run holds it \(hglock cd once pid=5@h\)/);
    expect(h.logs[2]).toMatch(/released meanwhile/);
  });

  it("an unnamed or untagged holder is another live holder", async () => {
    const h = harness([throws(busy(holderOf("hglock cd pid=7@h")))]);
    await expect(takeCdLock(h.deps, false)).resolves.toEqual({ holder: holderOf("hglock cd pid=7@h") });
    expect(h.sleeps).toEqual([]);
  });
});

describe("with the real lock and fake timers", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "performance"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const INTERVAL = 10_000;
  function realLoop(isHeld: () => Promise<boolean>, closeOnPass: number, intervalMs = INTERVAL) {
    const f = fakeLockSession(isHeld);
    const lockName = `cd-test-${hex()}`;
    const passes: { calls: number; aborted: boolean }[] = [];
    const h = harness([], {
      intervalMs,
      cycle: async (lock) => {
        passes.push({ calls: f.factoryCalls(), aborted: lock.signal.aborted });
        if (passes.length === closeOnPass) f.made().close();
      },
    });
    h.deps.tryAcquire = async () => {
      if (passes.length >= closeOnPass) throw busy(OTHER_LOOP);
      return acquireLockForTest(lockName, {}, f.factory);
    };
    return { f, passes, h };
  }

  it("T5: one slow lock check keeps the loop up on the same lock", async () => {
    let n = 0;
    const { f, passes, h } = realLoop(() => (++n === 1 ? after(4000, true)() : Promise.resolve(true)), 3);
    const done = runCdLoop(h.deps);
    await vi.advanceTimersByTimeAsync(3 * INTERVAL + 1000);
    await expect(done).resolves.toEqual(OTHER_LOOP);
    expect(passes).toEqual([
      { calls: 1, aborted: false },
      { calls: 1, aborted: false },
      { calls: 1, aborted: false },
    ]);
    expect(f.factoryCalls()).toBe(1);
  });

  it("T6: a lock check that gets no answer is retried as a loss: the lock is retaken and passes resume", async () => {
    let n = 0;
    const { f, passes, h } = realLoop(() => (++n === 1 ? never() : Promise.resolve(true)), 2, 60_000);
    const done = runCdLoop(h.deps);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(done).resolves.toEqual(OTHER_LOOP);
    expect(passes).toEqual([
      { calls: 1, aborted: false },
      { calls: 2, aborted: false },
    ]);
    expect(f.factoryCalls()).toBe(2);
    expect(h.logs.some((l) => /cd lock lost: .*\(timeout-exhausted\): lock check got no answer in 3 tries over 10000ms; retaking with backoff/.test(l))).toBe(true);
  });
});

describe("retrying", () => {
  const opts = () => {
    const logs: string[] = [];
    const sleeps: number[] = [];
    return { logs, sleeps, o: { attempts: 3, sleep: async (ms: number) => void sleeps.push(ms), log: (m: string) => void logs.push(m), backoff: () => 1000 } };
  };

  it("T7: one DNS failure is retried and logged with its try and reason", async () => {
    const { logs, sleeps, o } = opts();
    const fn = vi.fn().mockRejectedValueOnce(new Error("Could not resolve host: github.com")).mockResolvedValueOnce("fetched");
    await expect(retrying("git fetch origin", fn, o)).resolves.toBe("fetched");
    expect(logs).toEqual(["git fetch origin failed (try 1/3): Could not resolve host: github.com; retrying in 1.0s"]);
    expect(sleeps).toEqual([1000]);
  });

  it("T7: three failures throw the last error after two retry lines", async () => {
    const { logs, o } = opts();
    let i = 0;
    const fn = vi.fn(async () => {
      throw new Error(`down ${++i}`);
    });
    await expect(retrying("git fetch origin", fn, o)).rejects.toThrow("down 3");
    expect(fn).toHaveBeenCalledTimes(3);
    expect(logs).toHaveLength(2);
    expect(logs[1]).toContain("try 2/3");
  });
});

describe("waitOrAbort", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("resolves after the delay, or at once when the signal aborts", async () => {
    const c = new AbortController();
    let done = false;
    void waitOrAbort(5000, c.signal).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    let aborted = false;
    void waitOrAbort(60_000, c.signal).then(() => (aborted = true));
    c.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(aborted).toBe(true);
  });
});

const X = "aaaaaaaaaaaa1111111111111111111111111111";
const Y = "bbbbbbbbbbbb2222222222222222222222222222";

function cdWorld(tip: string, served: string) {
  const state = { tip, served: served.slice(0, 12) };
  const records: CdRecord[] = [];
  const deploys: string[] = [];
  const base: Omit<CycleDeps, "assertHeld" | "deploy"> = {
    fetch: async () => {},
    tip: async (b) => (b === "dev" ? state.tip : null),
    served: async () => state.served,
    records: () => records,
    record: (r) => void records.push(r),
    notify: () => {},
    log: () => {},
    now: () => Date.parse("2026-12-22T10:00:00Z"),
  };
  const cycleWith =
    (deploy: (sha: string, lock: Lock) => Promise<{ result: "ok" | "lost" }>) =>
    async (lock: Lock) => {
      await runCycle(
        {
          ...base,
          assertHeld: lock.assertHeld,
          deploy: async (_p, sha) => {
            deploys.push(sha.slice(0, 12));
            const out = await deploy(sha, lock);
            if (out.result === "ok") state.served = sha.slice(0, 12);
            return out;
          },
        },
        { only: ["development"] },
      );
    };
  return { state, records, deploys, cycleWith };
}

describe("a dev move after a lost lock", () => {
  it("T8: is deployed on the retaken lock", async () => {
    const a = fakeLock("a");
    const b = fakeLock("b");
    const w = cdWorld(X, X);
    let waits = 0;
    const h = harness([gives(a), gives(b), throws(busy(OTHER_LOOP))], {
      cycle: w.cycleWith(async () => ({ result: "ok" })),
      wait: async () => {
        if (++waits === 1) {
          w.state.tip = Y;
          a.lose();
        } else b.lose();
      },
    });
    await runCdLoop(h.deps);
    expect(w.deploys).toEqual([Y.slice(0, 12)]);
    expect(w.records.map((r) => `${r.result} ${r.sha.slice(0, 12)}`)).toEqual([`ok ${Y.slice(0, 12)}`]);
  });

  it("T8b: a deploy that loses the lock is not an attempt: the next pass deploys the same tip again", async () => {
    const a = fakeLock("a");
    const b = fakeLock("b");
    const w = cdWorld(Y, X);
    const h = harness([gives(a), gives(b), throws(busy(OTHER_LOOP))], {
      cycle: w.cycleWith(async (_sha, lock) => {
        if (lock === a.lock) {
          a.lose();
          return { result: "lost" };
        }
        return { result: "ok" };
      }),
      wait: async () => b.lose(),
    });
    await runCdLoop(h.deps);
    expect(w.deploys).toEqual([Y.slice(0, 12), Y.slice(0, 12)]);
    expect(w.records.map((r) => `${r.result} ${r.sha.slice(0, 12)}`)).toEqual([`ok ${Y.slice(0, 12)}`]);
  });
});
