// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type Clock, useElapsedSeconds } from "./use-elapsed";

/** A clock the test moves by hand. Interval callbacks fire as time passes their next due instant. */
function fakeClock(start: number) {
  let now = start;
  const timers = new Map<number, { fn: () => void; every: number; due: number }>();
  let nextId = 1;
  const clock: Clock = {
    now: () => now,
    setInterval: (fn, every) => {
      const id = nextId++;
      timers.set(id, { fn, every, due: now + every });
      return id;
    },
    clearInterval: (id) => void timers.delete(id),
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = [...timers.values()].filter((t) => t.due <= end).sort((a, b) => a.due - b.due)[0];
      if (!next) break;
      now = next.due;
      next.due += next.every;
      next.fn();
    }
    now = end;
  };
  return { clock, advance, active: () => timers.size };
}

describe("useElapsedSeconds", () => {
  it("derives whole seconds from the origin and ticks every second", () => {
    const { clock, advance } = fakeClock(1_000_000);
    const { result } = renderHook(() => useElapsedSeconds(1_000_000 - 3_400, clock));
    expect(result.current).toBe(3);
    act(() => advance(1_000));
    expect(result.current).toBe(4);
    act(() => advance(60_000));
    expect(result.current).toBe(64);
  });

  it("reads the clock instead of counting ticks, so a late or skipped tick never drifts", () => {
    const { clock, advance } = fakeClock(0);
    const { result } = renderHook(() => useElapsedSeconds(0, clock));
    let now = clock.now();
    clock.now = () => now; // the wall clock jumps (sleep, throttled tab) without the interval firing
    now = 5 * 60_000;
    act(() => advance(0));
    act(() => {
      now += 1_000;
      advance(1_000);
    });
    expect(result.current).toBe(301);
  });

  it("is 0 and runs no interval while idle, and never goes negative for an origin in the future", () => {
    const { clock, active } = fakeClock(10_000);
    const idle = renderHook(() => useElapsedSeconds(null, clock));
    expect(idle.result.current).toBe(0);
    expect(active()).toBe(0);
    const ahead = renderHook(() => useElapsedSeconds(12_000, clock));
    expect(ahead.result.current).toBe(0);
  });

  it("restarts from a new origin and stops ticking when it goes idle", () => {
    const { clock, advance, active } = fakeClock(100_000);
    const { result, rerender } = renderHook(({ origin }) => useElapsedSeconds(origin, clock), {
      initialProps: { origin: 100_000 - 10_000 as number | null },
    });
    expect(result.current).toBe(10);
    rerender({ origin: 100_000 - 90_000 });
    expect(result.current).toBe(90);
    rerender({ origin: null });
    expect(result.current).toBe(0);
    expect(active()).toBe(0);
    act(() => advance(5_000));
    expect(result.current).toBe(0);
  });
});
