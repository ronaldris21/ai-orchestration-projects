import { randomBytes } from "node:crypto";
import { connect, createServer } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHECK_BUDGET_MS,
  DETECT_BOUND_MS,
  HEARTBEAT_MS,
  type Lock,
  LockLostError,
  acquireLockForTest,
  awaitCheck,
  lockSessionName,
} from "./lock";
import { type FakeFactory, after, fakeLockSession as fake, never } from "./fake-lock-session";

const name = () => `test-${randomBytes(4).toString("hex")}`;

let warnings: string[];
const held: Lock[] = [];

async function take(f: FakeFactory, opts: { heartbeatMs?: number; checkBudgetMs?: number } = {}): Promise<Lock> {
  const lock = await acquireLockForTest(name(), { heartbeatMs: HEARTBEAT_MS, checkBudgetMs: CHECK_BUDGET_MS, ...opts }, f.factory);
  held.push(lock);
  return lock;
}

// Fake timers move a setImmediate that is scheduled during a tick to the next millisecond, and yieldToIO nests two.
const flush = () => vi.advanceTimersByTimeAsync(10);

const settle = (p: Promise<unknown>) => p.then(
  () => "resolved" as const,
  (e: unknown) => e,
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "performance"] });
  warnings = [];
  vi.spyOn(console, "error").mockImplementation((m: unknown) => void warnings.push(String(m)));
});

afterEach(async () => {
  while (held.length) await held.pop()!.release();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("lock check: a late answer is unknown, not lost", () => {
  it("U1: an answer after 2 s keeps the lock, with one query and one warning", async () => {
    const f = fake(after(2000, true));
    const lock = await take(f, { heartbeatMs: 1_000_000 });
    const check = lock.assertHeld();
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    await expect(check).resolves.toBeUndefined();
    expect(lock.signal.aborted).toBe(false);
    expect(f.made().isHeld).toHaveBeenCalledTimes(1);
    expect(warnings.filter((w) => w.includes("has no answer after"))).toHaveLength(1);
  });

  it("U2: a heartbeat answer at 9 900 ms is accepted; a checkpoint's stale answer is asked again", async () => {
    const hb = fake(after(9900, true));
    const lock = await take(hb);
    await vi.advanceTimersByTimeAsync(2000 + 9900 + 100);
    await flush();
    expect(lock.signal.aborted).toBe(false);

    let n = 0;
    const cp = fake(() => (n++ === 0 ? after(9900, true)() : Promise.resolve(true)));
    const lock2 = await take(cp, { heartbeatMs: 1_000_000 });
    const check = lock2.assertHeld();
    await vi.advanceTimersByTimeAsync(9900);
    await flush();
    await expect(check).resolves.toBeUndefined();
    expect(cp.made().isHeld).toHaveBeenCalledTimes(2);
  });

  it("U3: a query that never answers is lost after the bound, not before", async () => {
    const f = fake(never);
    const lock = await take(f, { heartbeatMs: 1_000_000 });
    const result = settle(lock.assertHeld());
    let done = false;
    void result.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(9999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    const err = (await result) as LockLostError;
    expect(err).toBeInstanceOf(LockLostError);
    expect(err.kind).toBe("timeout-exhausted");
    expect(err.message).toContain("(timeout-exhausted)");
    expect(lock.signal.aborted).toBe(true);
    expect(f.made().end).toHaveBeenCalled();
  });

  it("U4: a window that expired and then answers false is an immediate not-held", async () => {
    const f = fake(after(2000, false));
    const lock = await take(f, { heartbeatMs: 1_000_000 });
    const result = settle(lock.assertHeld());
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    const err = (await result) as LockLostError;
    expect(err.kind).toBe("not-held");
  });

  it("U5: a closed connection is an immediate loss, whether onClose or a FATAL rejection reports it", async () => {
    const f = fake(() => new Promise<boolean>((_, reject) => setTimeout(() => { f.made().close(); reject(Object.assign(new Error("closed"), { code: "CONNECTION_CLOSED" })); }, 500)));
    const lock = await take(f, { heartbeatMs: 1_000_000 });
    const result = settle(lock.assertHeld());
    await vi.advanceTimersByTimeAsync(500);
    const err = (await result) as LockLostError;
    expect(err.kind).toBe("connection-closed");
    expect(err.message).toContain("(connection-closed)");

    const g = fake(() => new Promise<boolean>((_, reject) => setTimeout(() => reject(Object.assign(new Error("terminating connection"), { severity: "FATAL", code: "57P01" })), 500)));
    const lock2 = await take(g, { heartbeatMs: 1_000_000 });
    const result2 = settle(lock2.assertHeld());
    await vi.advanceTimersByTimeAsync(500);
    expect(((await result2) as LockLostError).kind).toBe("connection-closed");
  });

  it("U6: a query error that is not a connection error is an immediate check-error", async () => {
    const f = fake(() => Promise.reject(Object.assign(new Error("syntax error at or near select"), { code: "42601" })));
    const lock = await take(f, { heartbeatMs: 1_000_000 });
    const err = (await settle(lock.assertHeld())) as LockLostError;
    expect(err.kind).toBe("check-error");
  });

  it("U7: the heartbeat skips a tick while a check is in flight", async () => {
    const f = fake(after(5000, true));
    await take(f);
    await vi.advanceTimersByTimeAsync(6999);
    expect(f.made().isHeld).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(f.made().isHeld).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.made().isHeld).toHaveBeenCalledTimes(2);
  });

  it("U8: a checkpoint waits for the in-flight check and then sends its own fresh query", async () => {
    let n = 0;
    const f = fake(() => (n++ === 0 ? after(2000, true)() : Promise.resolve(false)));
    const lock = await take(f);
    await vi.advanceTimersByTimeAsync(2500);
    const result = settle(lock.assertHeld());
    await vi.advanceTimersByTimeAsync(3999 - 2500);
    expect(f.made().isHeld).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4010 - 3999);
    expect(f.made().isHeld).toHaveBeenCalledTimes(2);
    expect(((await result) as LockLostError).kind).toBe("not-held");
  });

  it("the heartbeat sends its first query after heartbeatMs", async () => {
    const f = fake(() => Promise.resolve(true));
    await take(f);
    await vi.advanceTimersByTimeAsync(1999);
    expect(f.made().isHeld).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.made().isHeld).toHaveBeenCalledTimes(1);
  });

  it("U11: release gives a stuck unlock 2 s, then closes the connection and resolves with a warning", async () => {
    const f = fake(() => Promise.resolve(true), () => new Promise<void>(() => {}));
    const lock = await take(f, { heartbeatMs: 1_000_000 });
    const released = lock.release();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(released).resolves.toBeUndefined();
    expect(f.made().end).toHaveBeenCalled();
    expect(warnings.filter((w) => w.startsWith("warning:"))).toHaveLength(1);
  });

  it("U12: a bad budget is a TypeError before any connection is made", async () => {
    for (const checkBudgetMs of [0, 299, 120_001, Number.POSITIVE_INFINITY, Number.NaN]) {
      const f = fake(() => Promise.resolve(true));
      await expect(acquireLockForTest(name(), { checkBudgetMs }, f.factory), String(checkBudgetMs)).rejects.toBeInstanceOf(TypeError);
      expect(f.factoryCalls()).toBe(0);
    }
    const f = fake(() => Promise.resolve(true));
    await expect(acquireLockForTest(name(), { heartbeatMs: 49 }, f.factory)).rejects.toBeInstanceOf(TypeError);
    expect(f.factoryCalls()).toBe(0);
  });

  it("U13: a true that arrives together with a close is a connection-closed loss", async () => {
    const f = fake(() => {
      f.made().close();
      return Promise.resolve(true);
    });
    const lock = await take(f, { heartbeatMs: 1_000_000 });
    const err = (await settle(lock.assertHeld())) as LockLostError;
    expect(err.kind).toBe("connection-closed");
    expect(err.message).toContain("(connection-closed)");
  });

  it("U13b: a close that is already in the next poll phase is seen before the checkpoint returns", async () => {
    const f = fake(() => {
      setImmediate(() => setImmediate(() => f.made().close()));
      return Promise.resolve(true);
    });
    const lock = await take(f, { heartbeatMs: 1_000_000 });
    const result = settle(lock.assertHeld());
    await flush();
    expect(((await result) as LockLostError).kind).toBe("connection-closed");
  });

  it("U14: release while a check is pending makes that check reject as released, even if it answers true", async () => {
    const f = fake(after(200, true));
    const lock = await take(f, { heartbeatMs: 1_000_000 });
    const result = settle(lock.assertHeld());
    await vi.advanceTimersByTimeAsync(100);
    await lock.release();
    expect(f.made().end).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    const err = (await result) as LockLostError;
    expect(err).toBeInstanceOf(LockLostError);
    expect(err.kind).toBe("released");
  });

  it("U15: a silent loss is noticed within 2 x budget + heartbeat", async () => {
    expect(DETECT_BOUND_MS).toBe(22_000);
    let n = 0;
    const f = fake(() => (n++ === 0 ? after(9999, true)() : never()));
    const lock = await take(f);
    await vi.advanceTimersByTimeAsync(21_999);
    expect(lock.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(24_000 - 21_999);
    await flush();
    expect(lock.signal.aborted).toBe(true);
    expect((lock.signal.reason as LockLostError).kind).toBe("timeout-exhausted");
  });

  it("U16: a stale true at a checkpoint is asked again, and only after the first settled", async () => {
    let n = 0;
    const sent: number[] = [];
    const f = fake(() => {
      sent.push(performance.now());
      return n++ === 0 ? after(3000, true)() : after(500, true)();
    });
    const lock = await take(f, { heartbeatMs: 1_000_000 });
    const t0 = performance.now();
    const check = lock.assertHeld();
    await vi.advanceTimersByTimeAsync(3500);
    await flush();
    await expect(check).resolves.toBeUndefined();
    expect(f.made().isHeld).toHaveBeenCalledTimes(2);
    expect(sent[1]! - t0).toBeGreaterThanOrEqual(3000);
  });

  it("U16b: stale answers never pass a checkpoint", async () => {
    const f = fake(after(3000, true));
    const lock = await take(f, { heartbeatMs: 1_000_000 });
    const result = settle(lock.assertHeld());
    await vi.advanceTimersByTimeAsync(10_000);
    await flush();
    const err = (await result) as LockLostError;
    expect(err.kind).toBe("timeout-exhausted");
    expect(err.message).toContain("fresher than 2500ms");
  });
});

describe("awaitCheck", () => {
  it("windows are 15 %, 30 % and 55 % of the budget and the query is never re-sent", async () => {
    const slow: Array<[number, number]> = [];
    const query = vi.fn(never);
    const verdict = awaitCheck(query(), 10_000, new AbortController().signal, (w, t) => slow.push([w, t]));
    await vi.advanceTimersByTimeAsync(10_000);
    await flush();
    expect(await verdict).toMatchObject({ held: false, kind: "timeout-exhausted" });
    expect(slow).toEqual([
      [1500, 2],
      [4500, 3],
    ]);
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("U9: the poll phase runs before a window counts as expired", () => {
  it("an answer already in the socket buffer after a stall longer than the budget is still held", async () => {
    vi.useRealTimers();
    const server = createServer((socket) => {
      socket.on("data", () => {
        setTimeout(() => {
          setImmediate(() => {
            socket.write("r");
            const until = Date.now() + 700;
            while (Date.now() < until);
          });
        }, 500);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    const client = connect(port, "127.0.0.1");
    await new Promise<void>((r) => client.once("connect", r));
    const query = new Promise<boolean>((resolve) => {
      client.once("data", () => resolve(true));
      client.write("q");
    });
    const verdict = await awaitCheck(query, 1000, new AbortController().signal, () => {});
    client.destroy();
    server.close();
    expect(verdict).toEqual({ held: true });
  });
});

describe("the session name and its tag (CLK-233)", () => {
  it("T11: names the session after the lock, an optional tag, the pid and the host", () => {
    expect(lockSessionName("cd", "loop", 123, "h")).toBe("hglock cd loop pid=123@h");
    expect(lockSessionName("deploy", undefined, 123, "h")).toBe("hglock deploy pid=123@h");
  });

  it("T11: cuts the name at 63 characters, the Postgres limit", () => {
    expect(lockSessionName("cd", "loop", 123, "h".repeat(80))).toHaveLength(63);
  });

  it("T11: rejects a tag outside lowercase letters, digits and dashes", async () => {
    for (const tag of ["Bad Tag", "1loop", "", "x".repeat(13), "a;b"]) {
      await expect(acquireLockForTest(name(), { tag }, fake(async () => true).factory)).rejects.toThrow(TypeError);
    }
    held.push(await acquireLockForTest(name(), { tag: "loop" }, fake(async () => true).factory));
  });
});
