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

/** A fixed-size key over the parts, so no email, IP or missing IP can change what a key means or how big it is. */
function digest(...parts: string[]): string {
  const hash = createHash("sha256");
  parts.forEach((part, i) => hash.update(i === 0 ? part : `\0${part}`));
  return hash.digest("base64url");
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_MAX = 100;
const CEILING_BLOCK_MS = 15 * 60 * 1000;
const PINNED_AFTER = 5;
const PINNED_ENTRIES = 50_000;

type Account = { daily: number; windowEnd: number; blockedUntil: number };

/**
 * The per-account daily ceiling: after DAILY_MAX attempts in a 24 h window, one attempt per 15 minutes. Accounts that
 * passed PINNED_AFTER attempts live in their own store, so a spray of fresh emails can only evict accounts that have
 * 5 attempts or fewer to lose. Both stores move an entry to the back when it is updated, so expiry order isn't strict;
 * `get` checks expiry itself, so a stale entry is never believed and only frees its memory a little later.
 */
function createCeiling({ coldEntries, pinnedEntries }: { coldEntries: number; pinnedEntries: number }) {
  const cold = createExpiringStore<Account>({ maxEntries: coldEntries });
  const pinned = createExpiringStore<Account>({ maxEntries: pinnedEntries });
  const read = (key: string, now: number) => pinned.get(key, now) ?? cold.get(key, now);
  const write = (key: string, account: Account, now: number) => {
    if (account.daily > PINNED_AFTER || pinned.get(key, now)) {
      cold.delete(key);
      pinned.set(key, account, account.windowEnd, now);
    } else cold.set(key, account, account.windowEnd, now);
  };
  return {
    blockedUntil: (key: string, now: number) => read(key, now)?.blockedUntil ?? 0,
    count(key: string, now: number) {
      const current = read(key, now);
      const daily = (current?.daily ?? 0) + 1;
      const blockedUntil = daily >= DAILY_MAX ? now + CEILING_BLOCK_MS : 0;
      write(key, { daily, windowEnd: current?.windowEnd ?? now + DAY_MS, blockedUntil }, now);
    },
    undo(key: string, now: number) {
      const current = read(key, now);
      if (!current) return;
      const daily = current.daily - 1;
      if (daily <= 0) {
        cold.delete(key);
        pinned.delete(key);
      } else write(key, { ...current, daily, blockedUntil: daily >= DAILY_MAX ? current.blockedUntil : 0 }, now);
    },
    sizes: () => ({ cold: cold.size(), pinned: pinned.size() }),
  };
}

export type LoginVerdict = Verdict | { ok: false; invalid: true };

/**
 * Login attempts. An attempt is counted when it starts and forgiven by `succeed`, so parallel guesses can't slip past
 * the limits. Two limits apply. The delay: after 5 failures in a row for one email (and IP, when it comes from a
 * trusted proxy) the next attempt has to wait 1, 2, 4 ... up to 30 seconds, and a success resets it. The ceiling:
 * per account, whatever the IP, 100 attempts a day and then one per 15 minutes, so rotating X-Forwarded-For or
 * addresses never buys more guesses and online guessing is bounded to about 190 a day. A success only gives back its
 * own attempt. Nothing is locked for good, but a stranger who keeps polling an email also makes its owner wait; that
 * needs a second factor to fix (CLK-99). State is capped (see the options). Callers validate the email first
 * (src/lib/login-input.ts); an email over the limit is refused here too and nothing is stored for it.
 */
export function createLoginGuard({
  delayEntries = MAX_ENTRIES,
  coldEntries = MAX_ENTRIES,
  pinnedEntries = PINNED_ENTRIES,
}: { delayEntries?: number; coldEntries?: number; pinnedEntries?: number } = {}) {
  const delays = createExpiringStore<{ failures: number; blockedUntil: number }>({ maxEntries: delayEntries });
  const ceiling = createCeiling({ coldEntries, pinnedEntries });
  const keys = (ip: string | null, email: string) => {
    const normal = email.trim().toLowerCase();
    return { lane: digest("lane", ip ?? "*", normal), account: digest("acct", normal) };
  };
  return {
    attempt(ip: string | null, email: string, now = Date.now()): LoginVerdict {
      if (email.length > EMAIL_MAX) return { ok: false, invalid: true };
      const { lane, account } = keys(ip, email);
      const current = delays.get(lane, now);
      const until = Math.max(current?.blockedUntil ?? 0, ceiling.blockedUntil(account, now));
      if (until > now) return { ok: false, retryAfter: Math.ceil((until - now) / 1000) };
      const failures = (current?.failures ?? 0) + 1;
      delays.set(lane, { failures, blockedUntil: now + delaySeconds(failures) * 1000 }, now + FAILURE_WINDOW_MS, now);
      ceiling.count(account, now);
      return { ok: true };
    },
    succeed(ip: string | null, email: string, now = Date.now()): void {
      if (email.length > EMAIL_MAX) return;
      const { lane, account } = keys(ip, email);
      delays.delete(lane);
      ceiling.undo(account, now);
    },
    size: () => delays.size() + ceiling.sizes().cold + ceiling.sizes().pinned,
    sizes: () => ({ delays: delays.size(), ...ceiling.sizes() }),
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
