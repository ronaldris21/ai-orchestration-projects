import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DB_SESSION } from "@/db/client";
import {
  PURGE_INTERVAL_MS,
  PURGE_TICK_BUDGET_MS,
  PURGE_TOLERATED_FAILED_TICKS,
  RETENTION_BOUND_MS,
  type PurgeOutcome,
  purgeStatus,
  startTombstonePurger,
} from "./tombstone-purge";

const APP = { version: "abc123", env: "test" };
const KEY = Symbol.for("hourglass.tombstonePurge");
const DRAINED: PurgeOutcome = { deleted: 0, batches: 1, more: false, skipped: null };
const T0 = new Date("2026-12-09T10:00:00.000Z");

type Line = { evt: string; level: string; deleted: number | null; more: boolean | null; skipped: string | null };
let lines: string[];
const write = (l: string) => void lines.push(l);
const parsed = () => lines.map((l) => JSON.parse(l) as Line);
const startAt = (runOnce: () => Promise<PurgeOutcome>, extra: { intervalMs?: number; bootDelayMs?: number } = {}) =>
  startTombstonePurger({ runOnce, write, app: APP, intervalMs: 60_000, bootDelayMs: 1_000, ...extra });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

beforeEach(() => {
  lines = [];
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[KEY];
  vi.useRealTimers();
});

describe("the documented retention bound", () => {
  it("the documented bound covers interval, budget, last statement and tolerated failures", () => {
    const worst = PURGE_INTERVAL_MS * (1 + PURGE_TOLERATED_FAILED_TICKS) + PURGE_TICK_BUDGET_MS + DB_SESSION.statementTimeoutMs;
    expect(worst).toBeLessThanOrEqual(RETENTION_BOUND_MS);
  });
});

describe("the schedule", () => {
  it("runs once at boot, then every interval from tick start", async () => {
    const runOnce = vi.fn(async () => DRAINED);
    const purger = startAt(runOnce);
    await vi.advanceTimersByTimeAsync(999);
    expect(runOnce).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(runOnce).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(runOnce).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(runOnce).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runOnce).toHaveBeenCalledTimes(3);
    purger.stop();
  });

  it("measures the interval from tick start, so a slow tick does not push the next one", async () => {
    const starts: number[] = [];
    const runOnce = vi.fn(async () => {
      starts.push(Date.now() - T0.getTime());
      await sleep(10_000);
      return DRAINED;
    });
    const purger = startAt(runOnce);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(starts).toEqual([1_000, 61_000, 121_000]);
    purger.stop();
  });

  it("never overlaps a slow tick", async () => {
    let active = 0;
    let maxActive = 0;
    const runOnce = vi.fn(async () => {
      maxActive = Math.max(maxActive, ++active);
      await sleep(90_000);
      active--;
      return DRAINED;
    });
    const purger = startAt(runOnce);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(maxActive).toBe(1);
    expect(runOnce).toHaveBeenCalledTimes(3);
    purger.stop();
  });

  it("stop clears the timers", async () => {
    const runOnce = vi.fn(async () => DRAINED);
    const purger = startAt(runOnce);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(runOnce).toHaveBeenCalledTimes(1);
    purger.stop();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(runOnce).toHaveBeenCalledTimes(1);
  });

  it("stop during a running tick lets it finish but schedules nothing more", async () => {
    const runOnce = vi.fn(async () => {
      await sleep(5_000);
      return DRAINED;
    });
    const purger = startAt(runOnce);
    await vi.advanceTimersByTimeAsync(2_000);
    purger.stop();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(runOnce).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("one purger per process", () => {
  it("a second start is a no-op: one timer, one boot line", async () => {
    const first = vi.fn(async () => DRAINED);
    const second = vi.fn(async () => DRAINED);
    const a = startAt(first);
    const b = startAt(second);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(first).toHaveBeenCalledTimes(3);
    expect(second).not.toHaveBeenCalled();
    expect(parsed().filter((l) => l.evt === "tombstone_purge")).toHaveLength(1);
    a.stop();
    b.stop();
  });

  it("stop then start runs a new purger", async () => {
    const first = vi.fn(async () => DRAINED);
    const second = vi.fn(async () => DRAINED);
    startAt(first).stop();
    expect((globalThis as Record<symbol, unknown>)[KEY]).toBeUndefined();
    expect(purgeStatus()).toEqual({ lastDrainedAt: null, lastFailedAt: null });
    const b = startAt(second);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    b.stop();
  });
});

describe("lastDrainedAt", () => {
  it("is null before the first tick and stamped by a drained tick", async () => {
    const purger = startAt(async () => DRAINED);
    expect(purgeStatus()).toEqual({ lastDrainedAt: null, lastFailedAt: null });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(purgeStatus()).toEqual({ lastDrainedAt: new Date(T0.getTime() + 1_000).toISOString(), lastFailedAt: null });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(purgeStatus().lastDrainedAt).toBe(new Date(T0.getTime() + 61_000).toISOString());
    purger.stop();
  });

  it("a tick that returns more:true leaves lastDrainedAt unchanged", async () => {
    const outcomes: PurgeOutcome[] = [DRAINED, { deleted: 5_000, batches: 10, more: true, skipped: null }];
    const purger = startAt(async () => outcomes.shift() ?? DRAINED);
    await vi.advanceTimersByTimeAsync(1_000);
    const stamped = purgeStatus().lastDrainedAt;
    expect(stamped).not.toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(purgeStatus().lastDrainedAt).toBe(stamped);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(purgeStatus().lastDrainedAt).not.toBe(stamped);
    purger.stop();
  });

  it("a busy-skipped tick leaves lastDrainedAt unchanged", async () => {
    const outcomes: PurgeOutcome[] = [DRAINED, { deleted: 0, batches: 0, more: false, skipped: "busy" }];
    const purger = startAt(async () => outcomes.shift() ?? DRAINED);
    await vi.advanceTimersByTimeAsync(1_000);
    const stamped = purgeStatus().lastDrainedAt;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(purgeStatus().lastDrainedAt).toBe(stamped);
    purger.stop();
  });

  it("a failing tick keeps the schedule and leaves lastDrainedAt unchanged", async () => {
    const calls: string[] = [];
    const outcomes: Array<() => Promise<PurgeOutcome>> = [
      async () => DRAINED,
      async () => {
        throw Object.assign(new Error("CANARY failure text"), { code: "08006" });
      },
    ];
    const runOnce = vi.fn(async () => {
      calls.push("call");
      return (outcomes.shift() ?? (async () => DRAINED))();
    });
    const purger = startAt(runOnce);
    await vi.advanceTimersByTimeAsync(1_000);
    const stamped = purgeStatus().lastDrainedAt;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(purgeStatus().lastDrainedAt).toBe(stamped);
    expect(purgeStatus().lastFailedAt).toBe(new Date(T0.getTime() + 61_000).toISOString());
    const failure = parsed().at(-1);
    expect(failure).toMatchObject({ evt: "tombstone_purge", level: "error" });
    expect(lines.join("\n")).not.toContain("CANARY");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(3);
    purger.stop();
  });
});

describe("what a tick writes", () => {
  it("writes the boot line once, then only when rows were deleted or are left", async () => {
    const outcomes: PurgeOutcome[] = [DRAINED, DRAINED, { deleted: 3, batches: 1, more: false, skipped: null }, DRAINED, { deleted: 500, batches: 1, more: true, skipped: null }];
    const purger = startAt(async () => outcomes.shift() ?? DRAINED);
    await vi.advanceTimersByTimeAsync(1_000 + 4 * 60_000);
    expect(parsed().map((l) => [l.level, l.deleted, l.more])).toEqual([
      ["info", 0, false],
      ["info", 3, false],
      ["info", 500, true],
    ]);
    purger.stop();
  });

  it("writes nothing for a busy skip", async () => {
    const purger = startAt(async () => ({ deleted: 0, batches: 0, more: false, skipped: "busy" }));
    await vi.advanceTimersByTimeAsync(1_000 + 2 * 60_000);
    expect(lines).toEqual([]);
    purger.stop();
  });
});
