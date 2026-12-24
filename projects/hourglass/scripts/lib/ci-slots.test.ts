import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeLockSession, never } from "./fake-lock-session";
import vitestConfig from "../../vitest.config";
import {
  CI_SLOT_PREFIX,
  MEASURED,
  SLOT_LOCK_OPTS,
  acquireCiSlot,
  backoffMs,
  ciSlotsLimit,
  ciWorkers,
  parseCiSlots,
  readCiSlots,
  slotLockName,
  steadyMargin,
  withCiSlot,
} from "./ci-slots";
import { PROJECT_ROOT } from "./env";
import { LockBusyError, type Lock, acquireLockForTest, type acquireLock } from "./lock";

vi.mock("./cleanup", () => ({ registerCleanup: () => () => {} }));

const dir = mkdtempSync(join(tmpdir(), "ci-slots-test-"));
const file = (name: string, content: string) => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};
const newQueueDir = () => mkdtempSync(join(dir, "queue-"));
const absent = join(dir, "no-such-valve");
const config = (body: object) => file(`config-${Math.random().toString(36).slice(2)}.json`, JSON.stringify(body));

describe("slot budget", () => {
  it(`steady-state margin ${steadyMargin()} of ${MEASURED.maxConnections}: the worktree's ciSlots stays within max(1, floor((max - others) / runPeak))`, () => {
    const configured = readCiSlots({ valvePath: absent, configPath: join(PROJECT_ROOT, ".ai-setup", "config.json") });
    expect(configured).toBeLessThanOrEqual(ciSlotsLimit());
  });

  it("the limit never drops below 1, whatever the measured peak", () => {
    expect(ciSlotsLimit({ ...MEASURED, runPeak: 200 })).toBe(1);
    expect(ciSlotsLimit({ maxConnections: 100, fixedOthers: 21, runPeak: 20 })).toBe(3);
  });

  it("a worktree config of 4 is over the limit at the measured peak (limit 3: 3 x 23 + 21 = 90)", () => {
    expect(ciSlotsLimit()).toBe(3);
    expect(readCiSlots({ valvePath: absent, configPath: config({ ciSlots: 4 }) })).toBeGreaterThan(ciSlotsLimit());
  });
});

describe("parseCiSlots", () => {
  it("accepts 1..16 and rejects everything else, naming the source", () => {
    for (const n of [1, 2, 16]) expect(parseCiSlots(n, "x.json")).toBe(n);
    for (const bad of [0, 17, 2.5, "2", null, undefined, -1]) expect(() => parseCiSlots(bad, "x.json"), String(bad)).toThrow(/x\.json.*1 to 16/);
  });
});

describe("readCiSlots precedence: valve file, then the running worktree's config, then 1", () => {
  it("is 1 with no valve and a worktree config without the key", () => {
    expect(readCiSlots({ valvePath: absent, configPath: config({ maxBuilders: 3 }) })).toBe(1);
  });

  it("takes the worktree's ciSlots when the key exists", () => {
    expect(readCiSlots({ valvePath: absent, configPath: config({ ciSlots: 3 }) })).toBe(3);
  });

  it("a valve of 16 beats a worktree of 1", () => {
    expect(readCiSlots({ valvePath: file("valve-16", "16\n"), configPath: config({ ciSlots: 1 }) })).toBe(16);
  });

  it("a bad valve throws and names the file: 0, 17, x, empty, or unreadable (a directory)", () => {
    for (const [name, text] of [["v0", "0"], ["v17", "17"], ["vx", "x"], ["vempty", ""]] as const) {
      const path = file(name, text);
      expect(() => readCiSlots({ valvePath: path, configPath: config({}) }), name).toThrow(new RegExp(path));
    }
    expect(() => readCiSlots({ valvePath: dir, configPath: config({}) })).toThrow(new RegExp(dir));
  });

  it("a missing or invalid worktree config throws", () => {
    expect(() => readCiSlots({ valvePath: absent, configPath: join(dir, "missing.json") })).toThrow(/missing\.json/);
    const bad = file("bad.json", "{ nope");
    expect(() => readCiSlots({ valvePath: absent, configPath: bad })).toThrow(/bad\.json.*not valid JSON/);
    expect(() => readCiSlots({ valvePath: absent, configPath: config({ ciSlots: "2" }) })).toThrow(/ciSlots/);
  });

  it("never reads a main-checkout config: the only config.json read is the running worktree's", () => {
    const source = readFileSync(join(import.meta.dirname, "ci-slots-config.ts"), "utf8");
    expect(source.match(/config\.json/g)).toHaveLength(1);
    expect([...source.matchAll(/join\([^)]*config\.json"\)/g)].map((m) => m[0])).toEqual(['join(PROJECT_DIR, ".ai-setup", "config.json")']);
    expect(source).toMatch(/\.ai-setup", "\.state", "ci-slots"/);
  });
});

describe("ciWorkers", () => {
  const underPipeline = { CI: "1" };

  it("under the pipeline, N = 1 keeps vitest's default (cores - 1), never below 2", () => {
    expect(ciWorkers(10, 1, underPipeline)).toBe(9);
    expect(ciWorkers(2, 1, underPipeline)).toBe(2);
  });

  it("under the pipeline, shares the cores between slots, never below 2", () => {
    expect(ciWorkers(10, 2, underPipeline)).toBe(5);
    expect(ciWorkers(10, 16, underPipeline)).toBe(2);
  });

  it("is 2 outside the pipeline, whatever the cores and slots (CLK-243)", () => {
    for (const env of [{}, { CI: "" }, { CI: "0" }, { CI: "false" }]) {
      expect(ciWorkers(10, 1, env), JSON.stringify(env)).toBe(2);
      expect(ciWorkers(64, 1, env), JSON.stringify(env)).toBe(2);
    }
  });

  it("CI_WORKERS overrides the count in and outside the pipeline; an empty one is unset", () => {
    expect(ciWorkers(10, 1, { CI_WORKERS: "1" })).toBe(1);
    expect(ciWorkers(10, 1, { CI_WORKERS: "10" })).toBe(10);
    expect(ciWorkers(10, 1, { ...underPipeline, CI_WORKERS: "3" })).toBe(3);
    expect(ciWorkers(10, 1, { CI_WORKERS: "" })).toBe(2);
    expect(ciWorkers(10, 1, { ...underPipeline, CI_WORKERS: "" })).toBe(9);
  });

  it("rejects a CI_WORKERS that is not an integer from 1 to the core count", () => {
    for (const bad of ["0", "11", "-1", "2.5", "1e1", " 2", "all"]) {
      expect(() => ciWorkers(10, 1, { CI_WORKERS: bad }), bad).toThrow(/CI_WORKERS must be an integer from 1 to 10/);
    }
  });

  it("vitest.config.ts caps the workers at ciWorkers()", () => {
    expect((vitestConfig as { test?: { maxWorkers?: number } }).test?.maxWorkers).toBe(ciWorkers());
  });
});

const busy = () => new LockBusyError("x", { backendPid: 1, applicationName: "hglock ci-slot-0 pid=42@box", since: "2026-12-07T05:00:00.000Z" });
const fakeLock = (name: string): Lock => ({ name, acquiredAt: 0, signal: new AbortController().signal, assertHeld: async () => {}, release: async () => {} });
const noSleep = async () => {};

describe("acquireCiSlot with fakes", () => {
  it("passes exactly { heartbeatMs: 2 ** 31 - 1 } to every acquire: no checkTimeoutMs, no checkBudgetMs", async () => {
    const seen: unknown[] = [];
    const tryAcquire = (async (name: string, o: unknown) => {
      seen.push(o);
      if (seen.length < 3) throw busy();
      return fakeLock(name);
    }) as typeof acquireLock;
    await acquireCiSlot({ queueDir: newQueueDir(), slots: 3, tryAcquire, log: () => {}, sleep: noSleep });
    expect(seen).toHaveLength(3);
    for (const o of seen) expect(o).toEqual({ heartbeatMs: 2 ** 31 - 1 });
    expect(SLOT_LOCK_OPTS).toEqual({ heartbeatMs: 2 ** 31 - 1 });
  });

  it("tries only ci-slot-<k> names, in order, and never the deploy lock", async () => {
    const names: string[] = [];
    const tryAcquire = (async (name: string) => {
      names.push(name);
      throw busy();
    }) as typeof acquireLock;
    const stop = new Error("stop");
    await expect(acquireCiSlot({ queueDir: newQueueDir(), slots: 3, tryAcquire, log: () => {}, sleep: async () => { throw stop; } })).rejects.toBe(stop);
    expect(names).toEqual(["ci-slot-0", "ci-slot-1", "ci-slot-2"]);
    for (const n of names) expect(n).toMatch(/^ci-slot-\d+$/);
    expect(slotLockName(CI_SLOT_PREFIX, 4)).toBe("ci-slot-4");
  });

  it("all busy: logs the holders once, backs off, then takes the slot that freed up", async () => {
    let calls = 0;
    const tryAcquire = (async (name: string) => {
      if (++calls <= 2) throw busy();
      return fakeLock(name);
    }) as typeof acquireLock;
    const logs: string[] = [];
    const sleeps: number[] = [];
    const slot = await acquireCiSlot({ queueDir: newQueueDir(), slots: 2, tryAcquire, log: (m) => logs.push(m), backoff: (a) => 100 + a, sleep: async (ms) => void sleeps.push(ms) });
    expect(slot.index).toBe(0);
    expect(logs[0]).toMatch(/waiting for a CI slot.*pid=42@box since 2026-12-07T05:00:00.000Z/);
    expect(logs.filter((l) => /waiting for a CI slot/.test(l))).toHaveLength(1);
    expect(sleeps).toEqual([100]);
  });

  it("counts 53300 (too many clients) as busy", async () => {
    let calls = 0;
    const tryAcquire = (async (name: string) => {
      if (++calls <= 7) throw Object.assign(new Error("sorry, too many clients already"), { code: "53300" });
      return fakeLock(name);
    }) as typeof acquireLock;
    const slot = await acquireCiSlot({ queueDir: newQueueDir(), slots: 1, tryAcquire, log: () => {}, sleep: noSleep });
    expect(slot.index).toBe(0);
    expect(calls).toBe(8);
  });

  it("five consecutive other errors are retried, the sixth throws (masked)", async () => {
    let calls = 0;
    const tryAcquire = (async () => {
      calls++;
      throw new Error("connect ECONNREFUSED");
    }) as typeof acquireLock;
    await expect(acquireCiSlot({ queueDir: newQueueDir(), slots: 1, tryAcquire, log: () => {}, sleep: noSleep })).rejects.toThrow(/could not take a CI slot: connect ECONNREFUSED/);
    expect(calls).toBe(6);
  });

  it("does not claim the slots are busy when the attempts failed with other errors", async () => {
    const logs: string[] = [];
    const tryAcquire = (async () => {
      throw new Error("connect ECONNREFUSED");
    }) as typeof acquireLock;
    await expect(acquireCiSlot({ queueDir: newQueueDir(), slots: 1, tryAcquire, log: (m) => logs.push(m), sleep: noSleep })).rejects.toThrow(/ECONNREFUSED/);
    expect(logs).toEqual([]);
  });

  it("a busy answer resets the count of other errors", async () => {
    const script = ["err", "err", "err", "err", "busy", "err", "err", "err", "err", "ok"];
    const tryAcquire = (async (name: string) => {
      const step = script.shift();
      if (step === "err") throw new Error("boom");
      if (step === "busy") throw busy();
      return fakeLock(name);
    }) as typeof acquireLock;
    await expect(acquireCiSlot({ queueDir: newQueueDir(), slots: 1, tryAcquire, log: () => {}, sleep: noSleep })).resolves.toMatchObject({ index: 0 });
  });

  it("withCiSlot releases when fn throws, and leaves process.env untouched", async () => {
    let released = 0;
    const tryAcquire = (async (name: string) => ({ ...fakeLock(name), release: async () => void released++ })) as typeof acquireLock;
    const before = structuredClone(process.env);
    let inside: NodeJS.ProcessEnv = process.env;
    await expect(
      withCiSlot(async () => {
        inside = structuredClone(process.env);
        throw new Error("stage failed");
      }, { queueDir: newQueueDir(), slots: 1, tryAcquire }),
    ).rejects.toThrow("stage failed");
    expect(released).toBe(1);
    expect(inside).toEqual(before);
    expect(process.env).toEqual(before);
  });
});

describe("backoffMs", () => {
  it("grows 1.5x from 2 s to a 10 s cap, jittered between half and full", () => {
    expect(backoffMs(0, () => 1)).toBe(2000);
    expect(backoffMs(0, () => 0)).toBe(1000);
    expect(backoffMs(1, () => 1)).toBe(3000);
    expect(backoffMs(20, () => 1)).toBe(10_000);
    expect(backoffMs(20, () => 0)).toBe(5000);
  });
});

describe("a slot lock runs no heartbeat check (CLK-110: a slow check is unknown and retried until its budget runs out, then lost)", () => {
  afterEach(() => vi.useRealTimers());

  async function holdFor(opts: { heartbeatMs: number; checkBudgetMs?: number }, ms: number) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "performance"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const f = fakeLockSession(never);
    const lock = await acquireLockForTest("ci-slot-test", opts, f.factory);
    await vi.advanceTimersByTimeAsync(ms);
    return { lock, checks: f.made().isHeld.mock.calls.length };
  }

  it("with SLOT_LOCK_OPTS no check is sent in 30 minutes and the lock is never lost, although every check would hang", async () => {
    const { lock, checks } = await holdFor({ ...SLOT_LOCK_OPTS }, 30 * 60_000);
    expect(checks).toBe(0);
    expect(lock.signal.aborted).toBe(false);
    await lock.release();
  });

  it("control: with a normal heartbeat the same hanging checks do lose the lock", async () => {
    const { lock, checks } = await holdFor({ heartbeatMs: 50, checkBudgetMs: 300 }, 30_000);
    expect(checks).toBeGreaterThan(0);
    expect(lock.signal.aborted).toBe(true);
  });
});
