// Fixed-window attempt limiter kept in process memory. Hourglass runs as one Node process per environment, so this is
// enough for now; a multi-instance deploy would move it to Postgres.

export type Limiter = {
  /** Records an attempt for `key`. Returns false (and records nothing) once the key is over its limit. */
  hit(key: string, now?: number): boolean;
  /** Seconds until `key` may try again (0 when allowed). */
  retryAfter(key: string, now?: number): number;
  reset(key: string): void;
};

export function createLimiter({ max, windowMs }: { max: number; windowMs: number }): Limiter {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const live = (key: string, now: number) => {
    const b = buckets.get(key);
    if (b && b.resetAt <= now) {
      buckets.delete(key);
      return undefined;
    }
    return b;
  };
  return {
    hit(key, now = Date.now()) {
      if (buckets.size > 10_000) for (const k of buckets.keys()) live(k, now);
      const b = live(key, now);
      if (!b) {
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        return true;
      }
      if (b.count >= max) return false;
      b.count += 1;
      return true;
    },
    retryAfter(key, now = Date.now()) {
      const b = live(key, now);
      return b && b.count >= max ? Math.ceil((b.resetAt - now) / 1000) : 0;
    },
    reset(key) {
      buckets.delete(key);
    },
  };
}

/** Login: 10 attempts per 15 minutes per IP + email. Sign up: 20 per hour per IP. */
export const loginLimiter = createLimiter({ max: 10, windowMs: 15 * 60 * 1000 });
export const signupLimiter = createLimiter({ max: 20, windowMs: 60 * 60 * 1000 });

export function loginKey(ip: string, email: string): string {
  return `${ip}|${email.trim().toLowerCase()}`;
}
