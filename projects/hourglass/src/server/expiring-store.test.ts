import { describe, expect, it } from "vitest";
import { createExpiringStore } from "./expiring-store";

describe("createExpiringStore", () => {
  it("returns a value until it expires", () => {
    const s = createExpiringStore<number>({ maxEntries: 10 });
    s.set("k", 1, 100, 0);
    expect(s.get("k", 99)).toBe(1);
    expect(s.get("k", 100)).toBeUndefined();
  });

  it("never holds more than maxEntries, dropping the oldest first", () => {
    const s = createExpiringStore<number>({ maxEntries: 3 });
    for (let i = 0; i < 5; i++) s.set(`k${i}`, i, 1_000 + i, i);
    expect(s.size()).toBe(3);
    expect(s.get("k0", 5)).toBeUndefined();
    expect(s.get("k1", 5)).toBeUndefined();
    expect(s.get("k4", 5)).toBe(4);
  });

  it("re-setting a key moves it to the back of the eviction order", () => {
    const s = createExpiringStore<number>({ maxEntries: 2 });
    s.set("a", 1, 1_000, 0);
    s.set("b", 2, 1_000, 1);
    s.set("a", 3, 1_000, 2);
    s.set("c", 4, 1_000, 3);
    expect(s.get("a", 3)).toBe(3);
    expect(s.get("b", 3)).toBeUndefined();
  });

  it("removes expired entries on a write without looking at live ones", () => {
    const s = createExpiringStore<number>({ maxEntries: 1_000_000 });
    for (let i = 0; i < 1_000; i++) s.set(`old${i}`, i, 10, 0);
    s.set("fresh", 1, 1_000, 20);
    expect(s.size()).toBe(1);
  });

  it("expires in O(1) per write: 200,000 writes of short-lived keys stay fast", () => {
    const s = createExpiringStore<number>({ maxEntries: 50_000 });
    const start = performance.now();
    for (let i = 0; i < 200_000; i++) s.set(`k${i}`, i, i + 10, i);
    expect(s.size()).toBeLessThanOrEqual(11);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
