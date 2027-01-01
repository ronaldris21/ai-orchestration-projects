import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderError } from "./provider";
import type { BillingEvent } from "./sync";
import { type Job, startBillingWorker } from "./worker";

let worker: { stop(): void } | undefined;
let log: BillingEvent[];
beforeEach(() => {
  vi.useFakeTimers();
  log = [];
});
afterEach(() => {
  worker?.stop();
  vi.useRealTimers();
});
const start = (jobs: Job[], write: (e: BillingEvent) => void = (e) => void log.push(e)) => (worker = startBillingWorker(jobs, write));
const job = (name: string, run: () => Promise<void>, everyMs = 1_000, firstAfterMs = 100): Job => ({ name, everyMs, firstAfterMs, run });

describe("startBillingWorker", () => {
  it("runs each job after its first wait, then at its own pace", async () => {
    const runs: string[] = [];
    start([job("slow", async () => void runs.push("slow"), 3_000, 200), job("fast", async () => void runs.push("fast"))]);
    await vi.advanceTimersByTimeAsync(99);
    expect(runs).toEqual([]);
    await vi.advanceTimersByTimeAsync(3_101);
    expect(runs).toEqual(["fast", "slow", "fast", "fast", "fast", "slow"]);
  });

  it("never runs two jobs at once, also when one takes longer than the other's pace", async () => {
    let running = 0;
    let most = 0;
    const busy = (ms: number) => async () => {
      most = Math.max(most, ++running);
      await new Promise((done) => setTimeout(done, ms));
      running--;
    };
    const quick = vi.fn(busy(1));
    start([job("long", busy(5_000)), job("quick", quick)]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(most).toBe(1);
    expect(quick.mock.calls.length).toBeGreaterThan(1);
  });

  it.each<[string, () => Promise<void>]>([
    ["rejects", () => Promise.reject(new ProviderError("timeout"))],
    ["throws at once", () => { throw new ProviderError("timeout"); }],
  ])("a job that %s is logged by its name, and everything goes on", async (_, run) => {
    const other = vi.fn(async () => {});
    start([job("bad", run), job("good", other)]);
    await vi.advanceTimersByTimeAsync(1_200);
    expect(log).toEqual(Array.from({ length: 2 }, () => ({ evt: "billing_failed", step: "bad", code: "timeout" })));
    expect(other).toHaveBeenCalledTimes(2);
  });

  it("goes on when the log fails too", async () => {
    const bad = vi.fn(() => Promise.reject(new Error("canary7f3a")));
    start([job("bad", bad)], () => { throw new Error("no log"); });
    await vi.advanceTimersByTimeAsync(1_200);
    expect(bad).toHaveBeenCalledTimes(2);
  });

  it("starts once in a process, stops for good, and can start again", async () => {
    const [first, second] = [vi.fn(async () => {}), vi.fn(async () => {})];
    const one = start([job("first", first)]);
    expect(start([job("second", second)])).toBe(one);
    await vi.advanceTimersByTimeAsync(100);
    one.stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 0]);
    start([job("second", second)]);
    await vi.advanceTimersByTimeAsync(100);
    expect(second).toHaveBeenCalledOnce();
  });

  it("stopped while a job runs, starts no other", async () => {
    const gate = Promise.withResolvers<void>();
    const run = vi.fn(() => gate.promise);
    const w = start([job("held", run)]);
    await vi.advanceTimersByTimeAsync(100);
    w.stop();
    gate.resolve();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run).toHaveBeenCalledOnce();
  });

  it("never keeps the process alive", () => {
    vi.useRealTimers();
    const spy = vi.spyOn(globalThis, "setTimeout");
    start([job("idle", async () => {}, 60_000, 60_000)]);
    expect((spy.mock.results[0]!.value as NodeJS.Timeout).hasRef()).toBe(false);
    spy.mockRestore();
  });
});
