import "server-only";
import { createHash } from "node:crypto";
import { EMAIL_MAX } from "@/lib/login-input";
import { type RateLimitProfile, rateLimitProfile } from "@/lib/rate-limit-profile";
import { createExpiringStore } from "./expiring-store";
// Attempt limiters kept in process memory. Hourglass runs as one Node process per environment, so this is
// enough for now; a multi-instance deploy would move it to Postgres.

export type Limiter = {
  /** Records an attempt for `key`. Returns false (and records nothing) once the key is over its limit. */
  hit(key: string, now?: number): boolean;
  /** Seconds until `key` may try again (0 when allowed). */
  retryAfter(key: string, now?: number): number;
  reset(key: string): void;
};

const MAX_ENTRIES = 10_000;

export function createLimiter({ max, windowMs }: { max: number; windowMs: number }): Limiter {
  const buckets = createExpiringStore<{ count: number; resetAt: number }>({ maxEntries: MAX_ENTRIES });
  return {
    hit(key, now = Date.now()) {
      const b = buckets.get(key, now);
      if (!b) {
        buckets.set(key, { count: 1, resetAt: now + windowMs }, now + windowMs, now);
        return true;
      }
      if (b.count >= max) return false;
      b.count += 1;
      return true;
    },
    retryAfter(key, now = Date.now()) {
      const b = buckets.get(key, now);
      return b && b.count >= max ? Math.ceil((b.resetAt - now) / 1000) : 0;
    },
    reset(key) {
      buckets.delete(key);
    },
  };
}

export type Verdict = { ok: true } | { ok: false; retryAfter: number };

const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const FREE_FAILURES = 5;
const MAX_DELAY_S = 30;

/** Seconds to wait after the `failures`-th failure in a row: 0 up to 5, then 1, 2, 4, 8, 16, capped at 30. */
function delaySeconds(failures: number): number {
  return failures <= FREE_FAILURES ? 0 : Math.min(MAX_DELAY_S, 2 ** (failures - FREE_FAILURES - 1));
}

/** A fixed-size key, whatever the email or IP looks like, so case and spaces can't dodge the delay. Without a trusted IP the key is the email alone. */
function loginKey(ip: string | null, email: string): string {
  return createHash("sha256").update(ip ?? "*").update("\0").update(email.trim().toLowerCase()).digest("base64url");
}

/**
 * Login attempts. An attempt is counted as a failure when it starts and forgiven by `succeed`, so parallel guesses
 * can't slip past the delay. After 5 failures in a row for one email (and IP, when it comes from a trusted proxy) the
 * next attempt has to wait 1, 2, 4 ... up to 30 seconds. Nobody is locked out: once the delay is over the correct
 * password works, and a success resets the count. Without a trusted IP (no proxy configured, so the client could
 * forge it) the delay is per email, so rotating X-Forwarded-For never buys more guesses. State is capped at
 * `maxEntries` keys and the oldest goes first. Callers validate the email first (src/lib/login-input.ts); an email over
 * the limit is refused here too and nothing is stored for it.
 */
export function createLoginGuard({ maxEntries = MAX_ENTRIES }: { maxEntries?: number } = {}) {
  const state = createExpiringStore<{ failures: number; blockedUntil: number }>({ maxEntries });
  const tooLong = (email: string) => email.length > EMAIL_MAX;
  return {
    attempt(ip: string | null, email: string, now = Date.now()): Verdict {
      if (tooLong(email)) return { ok: false, retryAfter: 0 };
      const key = loginKey(ip, email);
      const current = state.get(key, now);
      if (current && current.blockedUntil > now) return { ok: false, retryAfter: Math.ceil((current.blockedUntil - now) / 1000) };
      const failures = (current?.failures ?? 0) + 1;
      state.set(key, { failures, blockedUntil: now + delaySeconds(failures) * 1000 }, now + FAILURE_WINDOW_MS, now);
      return { ok: true };
    },
    succeed(ip: string | null, email: string): void {
      if (!tooLong(email)) state.delete(loginKey(ip, email));
    },
    size: () => state.size(),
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
