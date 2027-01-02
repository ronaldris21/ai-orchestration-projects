import "server-only";
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { loginAttempts } from "@/db/schema";
import { isValidEmail } from "@/lib/login-input";
import { type RateLimitProfile, rateLimitProfile } from "@/lib/rate-limit-profile";
import { createExpiringStore } from "./expiring-store";
// Attempt limiters. The sign-up limits and the login delay and in-flight cap are kept in process memory: Hourglass
// runs as one Node process per environment. The login ceiling lives in Postgres, so a restart or deploy keeps it.

export type Limiter = {
  /** Records an attempt for `key`. Returns false (and records nothing) once the key is over its limit. */
  hit(key: string, now?: number): boolean;
  /** Seconds until `key` may try again (0 when allowed). */
  retryAfter(key: string, now?: number): number;
  reset(key: string): void;
};

export const MAX_ENTRIES = 10_000;

export type Rate = Readonly<{ max: number; windowMs: number }>;

export function createLimiter({ max, windowMs }: Rate): Limiter {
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
  return createHash("sha256").update(parts.join("\0")).digest("base64url");
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_MAX = 100;
const CEILING_BLOCK_MS = 15 * 60 * 1000;
const SWEEP_EVERY_MS = 60 * 1000;
const SWEEP_BATCH = 5_000;
const OK: Verdict = { ok: true };

/** One account's row in `login_attempts`, with times as ms since the epoch. */
export type CeilingRow = Readonly<{ attempts: number; windowEndsAt: number; blockedUntil: number | null }>;

/**
 * Pure. `others` is how many attempts on this account are in flight in this process, taken before this one: each is a
 * possible failure that is not in the row yet, so the 100th of them sets the 15-minute block ahead of its commit.
 */
export function ceilingVerdict(row: CeilingRow | undefined, now: number, others: number): Verdict {
  const live = row && row.windowEndsAt > now ? row : undefined;
  if (live?.blockedUntil && live.blockedUntil > now) return { ok: false, retryAfter: Math.max(1, Math.ceil((live.blockedUntil - now) / 1000)) };
  if (others > 0 && (live?.attempts ?? 0) + others >= DAILY_MAX) return { ok: false, retryAfter: CEILING_BLOCK_MS / 1000 };
  return OK;
}

export type AttemptCeiling = {
  /** One primary-key SELECT, then `ceilingVerdict`. Never writes. */
  check(key: string, now: number, others: number): Promise<Verdict>;
  /** Counts one failed attempt. Only the guard's failure path calls it. */
  fail(key: string, now: number): Promise<void>;
  /** Starts `sweepLoginAttempts` detached if a minute has passed since the last start. Never awaited, never throws. */
  sweepSoon(now: number): void;
};

const at = (ms: number) => new Date(ms).toISOString();

/** The per-account ceiling in Postgres: DAILY_MAX failed attempts per 24 h window, then one per 15 minutes. */
export function createAttemptCeiling(): AttemptCeiling {
  let lastSweep = Number.NEGATIVE_INFINITY;
  return {
    async check(key, now, others) {
      const [row] = await getDb()
        .select({ attempts: loginAttempts.attempts, windowEndsAt: loginAttempts.windowEndsAt, blockedUntil: loginAttempts.blockedUntil })
        .from(loginAttempts)
        .where(eq(loginAttempts.key, key));
      return ceilingVerdict(row && { attempts: row.attempts, windowEndsAt: row.windowEndsAt.getTime(), blockedUntil: row.blockedUntil?.getTime() ?? null }, now, others);
    },
    async fail(key, now) {
      const ended = sql`${loginAttempts.windowEndsAt} <= ${at(now)}::timestamptz`;
      await getDb()
        .insert(loginAttempts)
        .values({ key, attempts: 1, windowEndsAt: new Date(now + DAY_MS), blockedUntil: null })
        .onConflictDoUpdate({
          target: loginAttempts.key,
          set: {
            attempts: sql`CASE WHEN ${ended} THEN 1 ELSE ${loginAttempts.attempts} + 1 END`,
            windowEndsAt: sql`CASE WHEN ${ended} THEN ${at(now + DAY_MS)}::timestamptz ELSE ${loginAttempts.windowEndsAt} END`,
            blockedUntil: sql`CASE WHEN ${ended} THEN NULL
              WHEN ${loginAttempts.attempts} + 1 >= ${DAILY_MAX} THEN GREATEST(${loginAttempts.blockedUntil}, ${at(now + CEILING_BLOCK_MS)}::timestamptz)
              ELSE ${loginAttempts.blockedUntil} END`,
          },
        });
    },
    sweepSoon(now) {
      if (now - lastSweep < SWEEP_EVERY_MS) return;
      lastSweep = now;
      sweepLoginAttempts(now).catch(() => {});
    },
  };
}

/** Deletes up to `limit` rows whose window has ended, skipping rows another statement holds. Safe to run twice. Returns the count. */
export async function sweepLoginAttempts(now: number, limit = SWEEP_BATCH): Promise<number> {
  const result = await getDb().execute(sql`WITH doomed AS MATERIALIZED (
    SELECT key FROM login_attempts WHERE window_ends_at <= ${at(now)}::timestamptz ORDER BY window_ends_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    DELETE FROM login_attempts USING doomed WHERE login_attempts.key = doomed.key`);
  return result.count;
}

/** A count per key held only while attempts are in flight: at most one key per slot, deleted when its count reaches 0. */
function createCounter() {
  const counts = new Map<string, number>();
  return {
    get: (key: string) => counts.get(key) ?? 0,
    /** Adds one and returns the count before it. */
    take(key: string) {
      const before = counts.get(key) ?? 0;
      counts.set(key, before + 1);
      return before;
    },
    release(key: string) {
      const left = (counts.get(key) ?? 1) - 1;
      if (left > 0) counts.set(key, left);
      else counts.delete(key);
    },
    size: () => counts.size,
  };
}

type Lane = Readonly<{ failures: number; blockedUntil: number }>;

/** The progressive delay: committed failures in a capped store, plus the attempts in flight on each lane. */
function createLanes(maxEntries: number) {
  const store = createExpiringStore<Lane>({ maxEntries });
  const pending = createCounter();
  return {
    /** Seconds this lane must still wait (0 = go), from committed failures plus attempts in flight. Never writes. */
    wait(lane: string, now: number): number {
      const committed = store.get(lane, now);
      if (committed && committed.blockedUntil > now) return Math.ceil((committed.blockedUntil - now) / 1000);
      const inFlight = pending.get(lane);
      return inFlight > 0 ? delaySeconds((committed?.failures ?? 0) + inFlight) : 0;
    },
    take: pending.take,
    release: pending.release,
    /** One more committed failure on top of whatever the store holds now; never shortens a block. */
    fail(lane: string, now: number) {
      const current = store.get(lane, now);
      const failures = (current?.failures ?? 0) + 1;
      const blockedUntil = Math.max(current?.blockedUntil ?? 0, now + delaySeconds(failures) * 1000);
      store.set(lane, { failures, blockedUntil }, now + FAILURE_WINDOW_MS, now);
    },
    size: store.size,
    pendingKeys: pending.size,
  };
}

export type LoginOutcome =
  | { ok: true }
  | { ok: false; invalid: true }
  | { ok: false; rejected: true }
  | { ok: false; retryAfter: number };

export const MAX_IN_FLIGHT = 32;

/**
 * Sign-in and password-change attempts (one shared budget per account). Only failures are recorded, and a success writes nothing to the limiter's state, so once it returns
 * nothing shows that the login happened. Three limits apply, in this order. The delay (memory): the first 5 failures on
 * an email (and IP, once a trusted proxy exists) are free, then each attempt waits 1, 2, 4 ... up to 30 s. The in-flight cap (memory):
 * at most MAX_IN_FLIGHT logins run at once in a process; the rest are told to retry in 1 second. The ceiling
 * (Postgres, `login_attempts`): per account, whatever the IP, 100 failed attempts a day and then one per 15 minutes,
 * so online guessing is bounded to about 196 a day, and a restart or deploy keeps it. Attempts in flight are counted
 * with the committed failures, so parallel guesses can't slip through. Nothing is locked for good, but a stranger who
 * keeps polling an email also makes its owner wait; that needs another way to sign in (CLK-99, CLK-88). Callers
 * validate the input first (src/lib/login-input.ts); an email that fails the same check is refused here and nothing
 * is stored for it.
 */
export function createLoginGuard({
  delayEntries = MAX_ENTRIES,
  maxInFlight = MAX_IN_FLIGHT,
  ceiling = createAttemptCeiling(),
}: { delayEntries?: number; maxInFlight?: number; ceiling?: AttemptCeiling } = {}) {
  const lanes = createLanes(delayEntries);
  const accounts = createCounter();
  let inFlight = 0;

  type Slot = { lane: string; account: string; others: number };
  async function attempt(slot: Slot, signIn: () => Promise<boolean>, now: number): Promise<LoginOutcome> {
    let reachedSignIn = false;
    let signedIn = false;
    try {
      const verdict = await ceiling.check(slot.account, now, slot.others);
      if (!verdict.ok) return verdict;
      reachedSignIn = true;
      signedIn = await signIn();
      return signedIn ? { ok: true } : { ok: false, rejected: true };
    } finally {
      await settle(slot, now, { signedIn, reachedSignIn });
    }
  }

  /** Runs synchronously up to its first await. The slot is held until the ceiling has the failure, so a failure is never in neither place. */
  async function settle(slot: Slot, now: number, outcome: { signedIn: boolean; reachedSignIn: boolean }) {
    try {
      lanes.release(slot.lane);
      if (outcome.signedIn) return;
      lanes.fail(slot.lane, now);
      if (outcome.reachedSignIn) await ceiling.fail(slot.account, now);
      ceiling.sweepSoon(now);
    } finally {
      accounts.release(slot.account);
      inFlight -= 1;
    }
  }

  return {
    /** Validates and limits, runs `signIn` in an in-flight slot, and records the attempt only if it didn't sign in. */
    async run(ip: string | null, email: string, signIn: () => Promise<boolean>, now = Date.now()): Promise<LoginOutcome> {
      const trimmed = email.trim();
      if (!isValidEmail(trimmed)) return { ok: false, invalid: true };
      const normal = trimmed.toLowerCase();
      const lane = digest("lane", ip ?? "*", normal);
      const account = digest("acct", normal);
      const wait = lanes.wait(lane, now);
      if (wait > 0) return { ok: false, retryAfter: wait };
      if (inFlight >= maxInFlight) return { ok: false, retryAfter: 1 };
      lanes.take(lane);
      const others = accounts.take(account);
      inFlight += 1;
      return attempt({ lane, account, others }, signIn, now);
    },
    size: lanes.size,
    pendingLanes: lanes.pendingKeys,
    pendingAccounts: accounts.size,
    inFlight: () => inFlight,
  };
}

export type LoginGuard = ReturnType<typeof createLoginGuard>;

/** Records the attempt in every tier, or in none when one of them refuses it. */
function hitAll(tiers: readonly [Limiter, string][], now: number): Verdict {
  const wait = Math.max(...tiers.map(([limiter, key]) => limiter.retryAfter(key, now)));
  if (wait > 0) return { ok: false, retryAfter: wait };
  for (const [limiter, key] of tiers) limiter.hit(key, now);
  return OK;
}

export type SignupLimits = Readonly<{ perEmail: Rate; perDomain: Rate; global: Rate }>;

/** Shared-mailbox providers: one domain key there would let one client lock out every new user of the provider. Exact, lowercase host match. */
export const CONSUMER_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "icloud.com", "me.com", "mac.com",
  "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.de", "web.de", "yandex.ru", "mail.ru", "qq.com", "163.com", "zoho.com", "fastmail.com",
]);

const SIGNUP_WINDOW_MS = 15 * 60 * 1000;

/** Sign-up attempts per 15 minutes. "e2e" is for throwaway test servers only; see src/lib/rate-limit-profile.ts. */
export const SIGNUP_LIMITS: Record<RateLimitProfile, SignupLimits> = {
  standard: {
    perEmail: { max: 5, windowMs: SIGNUP_WINDOW_MS },
    perDomain: { max: 20, windowMs: SIGNUP_WINDOW_MS },
    global: { max: 250, windowMs: SIGNUP_WINDOW_MS },
  },
  e2e: {
    perEmail: { max: 20, windowMs: SIGNUP_WINDOW_MS },
    perDomain: { max: 2_000, windowMs: SIGNUP_WINDOW_MS },
    global: { max: 4_000, windowMs: SIGNUP_WINDOW_MS },
  },
};

/**
 * Sign-ups, with no client IP: per email, per email domain (skipped for CONSUMER_DOMAINS) and one global backstop. An attempt
 * refused by any limit records nothing in any of them. A client rotating both email and domain can still use up the global cap.
 * A sign-up whose `invitedEmail` (the address a still-valid invite is bound to) is the same address skips the domain tier:
 * it neither checks nor uses that budget, so a flood at a company domain cannot refuse the people it invited on that tier;
 * the per-email and global tiers still apply.
 * `email` must already pass isValidEmail.
 */
export function createSignupGuard(limits: SignupLimits = SIGNUP_LIMITS.standard) {
  const perEmail = createLimiter(limits.perEmail);
  const perDomain = createLimiter(limits.perDomain);
  const global = createLimiter(limits.global);
  return (email: string, now = Date.now(), invitedEmail?: string | null): Verdict => {
    const normal = email.trim().toLowerCase();
    const invited = invitedEmail != null && invitedEmail.trim().toLowerCase() === normal;
    const domain = normal.slice(normal.lastIndexOf("@") + 1);
    const tiers: [Limiter, string][] = [[perEmail, digest("signup-email", normal)], [global, "global"]];
    if (!CONSUMER_DOMAINS.has(domain) && !invited) tiers.push([perDomain, digest("signup-domain", domain)]);
    return hitAll(tiers, now);
  };
}

const LINK_WINDOW_MS = 15 * 60 * 1000;

/**
 * Requests for a link by email: per address, and per IP once a trusted proxy names one. Each purpose has its own budget.
 * Callers ask before they look the address up, so a refusal says nothing about it. `email` must already pass isValidEmail.
 */
export function createLinkGuard(limits: { perEmail: Rate; perIp: Rate } = { perEmail: { max: 5, windowMs: LINK_WINDOW_MS }, perIp: { max: 20, windowMs: LINK_WINDOW_MS } }) {
  const perEmail = createLimiter(limits.perEmail);
  const perIp = createLimiter(limits.perIp);
  return (purpose: string, email: string, ip: string | null, now = Date.now()): Verdict => {
    const tiers: [Limiter, string][] = [[perEmail, digest("link-email", purpose, email.trim().toLowerCase())]];
    if (ip !== null) tiers.push([perIp, digest("link-ip", purpose, ip)]);
    return hitAll(tiers, now);
  };
}

export const checkLogin = createLoginGuard();
export const checkLinkRequest = createLinkGuard();
export const checkSignup = createSignupGuard(SIGNUP_LIMITS[rateLimitProfile(process.env)]);
