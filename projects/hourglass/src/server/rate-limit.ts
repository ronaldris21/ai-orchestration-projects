import "server-only";
import { type RateLimitProfile, rateLimitProfile } from "@/lib/rate-limit-profile";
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

export function loginKey(ip: string, email: string): string {
  return `${ip}|${email.trim().toLowerCase()}`;
}

export type Verdict = { ok: true } | { ok: false; retryAfter: number };

/**
 * Login attempts: 10 per 15 minutes per IP + email when the IP comes from a trusted proxy, plus a cap of 30 per email
 * across all IPs. Without a trusted IP (no proxy configured: the client could forge it) the limit is 10 per email.
 * Rotating X-Forwarded-For therefore never buys more guesses against one account.
 */
export function createLoginGuard() {
  const perIpEmail = createLimiter({ max: 10, windowMs: 15 * 60 * 1000 });
  const perEmail = createLimiter({ max: 30, windowMs: 15 * 60 * 1000 });
  return (ip: string | null, email: string, now = Date.now()): Verdict => {
    const checks: [Limiter, string][] = ip
      ? [
          [perIpEmail, loginKey(ip, email)],
          [perEmail, loginKey("*", email)],
        ]
      : [[perIpEmail, loginKey("*", email)]];
    for (const [limiter, key] of checks) {
      if (!limiter.hit(key, now)) return { ok: false, retryAfter: limiter.retryAfter(key, now) };
    }
    return { ok: true };
  };
}

export type SignupLimits = { perIp: number; global: number };

/** Sign-ups per hour. "e2e" is for throwaway test servers only; see src/lib/rate-limit-profile.ts. */
export const SIGNUP_LIMITS: Record<RateLimitProfile, SignupLimits> = {
  standard: { perIp: 20, global: 300 },
  e2e: { perIp: 1000, global: 10_000 },
};

/** Sign-ups: 20 per hour per trusted IP; without a trusted IP, a global 300 per hour so a flood can't run unchecked. */
export function createSignupGuard(limits: SignupLimits = SIGNUP_LIMITS.standard) {
  const perIp = createLimiter({ max: limits.perIp, windowMs: 60 * 60 * 1000 });
  const global = createLimiter({ max: limits.global, windowMs: 60 * 60 * 1000 });
  return (ip: string | null, now = Date.now()): Verdict => {
    const [limiter, key] = ip ? [perIp, ip] : [global, "*"];
    return limiter.hit(key, now) ? { ok: true } : { ok: false, retryAfter: limiter.retryAfter(key, now) };
  };
}

export const checkLogin = createLoginGuard();
export const checkSignup = createSignupGuard(SIGNUP_LIMITS[rateLimitProfile(process.env)]);
