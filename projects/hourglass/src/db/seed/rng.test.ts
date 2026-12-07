import { describe, expect, it } from "vitest";
import { createRng } from "./rng";

describe("createRng", () => {
  it("same seed, same sequence; different seed, different sequence", () => {
    const a = createRng("x");
    const b = createRng("x");
    const c = createRng("y");
    const seqA = Array.from({ length: 20 }, () => a.next());
    expect(Array.from({ length: 20 }, () => b.next())).toEqual(seqA);
    expect(Array.from({ length: 20 }, () => c.next())).not.toEqual(seqA);
  });

  it("is pinned: the first values never change (a changed algorithm would reshuffle every seed)", () => {
    const r = createRng("hourglass");
    expect([r.int(0, 999), r.int(0, 999), r.int(0, 999)]).toEqual([...pinned]);
  });

  it("next() stays in [0, 1)", () => {
    const r = createRng("range");
    for (let i = 0; i < 5000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("int() covers both ends of the range and nothing outside", () => {
    const r = createRng("int");
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(r.int(3, 8));
    expect([...seen].sort()).toEqual([3, 4, 5, 6, 7, 8]);
    expect(r.int(5, 5)).toBe(5);
    expect(() => r.int(2, 1)).toThrow(RangeError);
    expect(() => r.int(0.5, 2)).toThrow(RangeError);
  });

  it("chance() tracks its probability", () => {
    const r = createRng("chance");
    const hits = Array.from({ length: 10_000 }, () => r.chance(0.3)).filter(Boolean).length;
    expect(hits / 10_000).toBeGreaterThan(0.27);
    expect(hits / 10_000).toBeLessThan(0.33);
    expect(r.chance(0)).toBe(false);
    expect(r.chance(1)).toBe(true);
  });

  it("pick() and weighted() respect their inputs", () => {
    const r = createRng("pick");
    expect(() => r.pick([])).toThrow(RangeError);
    expect(r.pick(["only"])).toBe("only");
    const counts = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 6000; i++) counts[r.weighted(["a", "b", "c"] as const, (k) => ({ a: 1, b: 2, c: 0 })[k])]++;
    expect(counts.c).toBe(0);
    expect(counts.b / counts.a).toBeGreaterThan(1.7);
    expect(counts.b / counts.a).toBeLessThan(2.3);
    expect(() => r.weighted(["a"], () => 0)).toThrow(RangeError);
  });

  it("shuffle() returns a permutation and leaves the input alone", () => {
    const r = createRng("shuffle");
    const input = Array.from({ length: 50 }, (_, i) => i);
    const out = r.shuffle(input);
    expect(input).toEqual(Array.from({ length: 50 }, (_, i) => i));
    expect([...out].sort((a, b) => a - b)).toEqual(input);
    expect(out).not.toEqual(input);
  });

  it("uuid() is a valid, unique version 4 UUID", () => {
    const r = createRng("uuid");
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const id = r.uuid();
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      seen.add(id);
    }
    expect(seen.size).toBe(2000);
  });

  it("hex() has the requested length", () => {
    const r = createRng("hex");
    expect(r.hex(32)).toMatch(/^[0-9a-f]{32}$/);
    expect(r.hex(5)).toHaveLength(5);
  });

  it("fork() streams are independent of how much the parent has consumed", () => {
    const a = createRng("p");
    const b = createRng("p");
    for (let i = 0; i < 100; i++) a.next();
    expect(a.fork("child").next()).toBe(b.fork("child").next());
    expect(b.fork("one").next()).not.toBe(b.fork("two").next());
  });
});

const pinned = [36, 652, 454] as const; // recorded from the implementation: a regression pin, not a spec
