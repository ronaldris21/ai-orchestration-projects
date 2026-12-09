import "server-only";
// A Map of entries that all live for the same length of time, kept in the order they expire. That makes expiry O(1)
// per write (drop from the front until the first live entry) and gives a hard size cap by dropping the oldest entry.
// Callers that update an entry (set again) move it to the back, so with differing expiry times the order is only
// approximately expiry order. That never changes an answer, because `get` checks expiry itself; a stale entry behind
// a live one only keeps its memory until the front reaches it, and the cap holds regardless.

export type ExpiringStore<V> = {
  /** The live value for `key`, or undefined once it has expired. */
  get(key: string, now: number): V | undefined;
  /** Stores `value` until `expiresAt` and moves it to the back. Uniform lifetimes keep the order exact. */
  set(key: string, value: V, expiresAt: number, now: number): void;
  delete(key: string): void;
  size(): number;
};

export function createExpiringStore<V>({ maxEntries }: { maxEntries: number }): ExpiringStore<V> {
  const entries = new Map<string, { value: V; expiresAt: number }>();
  const dropExpired = (now: number) => {
    for (const [key, entry] of entries) {
      if (entry.expiresAt > now) break;
      entries.delete(key);
    }
  };
  return {
    get(key, now) {
      const entry = entries.get(key);
      return entry && entry.expiresAt > now ? entry.value : undefined;
    },
    set(key, value, expiresAt, now) {
      dropExpired(now);
      entries.delete(key);
      while (entries.size >= maxEntries) {
        const oldest = entries.keys().next();
        if (oldest.done) break;
        entries.delete(oldest.value);
      }
      entries.set(key, { value, expiresAt });
    },
    delete(key) {
      entries.delete(key);
    },
    size: () => entries.size,
  };
}
