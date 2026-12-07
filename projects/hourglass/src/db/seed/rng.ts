/**
 * Seeded pseudo-random numbers for the seed generator. Same seed string, same sequence, on every machine.
 * `fork(label)` gives an independent stream, so adding a member or a workspace never reshuffles the others.
 */

export type Rng = {
  /** The seed string this stream was created from. */
  readonly seed: string;
  /** Uniform in [0, 1). */
  next(): number;
  /** Uniform integer in [min, max], both inclusive. */
  int(min: number, max: number): number;
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
  /** Picks by weight; items with weight <= 0 are never picked. */
  weighted<T>(items: readonly T[], weight: (item: T) => number): T;
  /** Returns a shuffled copy (Fisher-Yates). */
  shuffle<T>(items: readonly T[]): T[];
  /** Random lowercase hex string of `length` characters. */
  hex(length: number): string;
  /** A random RFC 4122 version 4 UUID. */
  uuid(): string;
  fork(label: string): Rng;
};

/** FNV-1a, 32 bit. */
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function createRng(seed: string): Rng {
  // mulberry32, seeded from the hash of the string
  let state = hash32(seed);
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number): number => {
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) throw new RangeError(`bad int range ${min}..${max}`);
    return min + Math.floor(next() * (max - min + 1));
  };
  const hex = (length: number): string => {
    let out = "";
    while (out.length < length) out += int(0, 0xffff).toString(16).padStart(4, "0");
    return out.slice(0, length);
  };
  const rng: Rng = {
    seed,
    next,
    int,
    chance: (p) => next() < p,
    pick: (items) => {
      if (items.length === 0) throw new RangeError("pick from an empty list");
      return items[int(0, items.length - 1)];
    },
    weighted: (items, weight) => {
      const total = items.reduce((s, it) => s + Math.max(0, weight(it)), 0);
      if (!(total > 0)) throw new RangeError("weighted pick needs a positive total weight");
      let x = next() * total;
      for (const it of items) {
        x -= Math.max(0, weight(it));
        if (x < 0) return it;
      }
      return items[items.length - 1];
    },
    shuffle: (items) => {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = int(0, i);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
    hex,
    uuid: () => {
      const h = hex(32).split("");
      h[12] = "4"; // version
      h[16] = "89ab"[int(0, 3)]; // variant
      const s = h.join("");
      return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
    },
    fork: (label) => createRng(`${seed}/${label}`),
  };
  return rng;
}
