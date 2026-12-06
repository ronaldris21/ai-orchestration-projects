import { describe, expect, it } from "vitest";
import { createLimiter, createLoginGuard, createSignupGuard } from "./rate-limit";

describe("createLimiter", () => {
  it("allows max attempts per window, then blocks until the window ends", () => {
    const l = createLimiter({ max: 10, windowMs: 15 * 60_000 });
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) expect(l.hit("k", t0 + i)).toBe(true);
    expect(l.hit("k", t0 + 11)).toBe(false);
    expect(l.retryAfter("k", t0 + 11)).toBeGreaterThan(14 * 60);
    expect(l.hit("other", t0 + 11)).toBe(true);
    expect(l.hit("k", t0 + 15 * 60_000)).toBe(true);
    expect(l.retryAfter("k", t0 + 15 * 60_000)).toBe(0);
  });

  it("reset clears a key", () => {
    const l = createLimiter({ max: 1, windowMs: 1000 });
    expect(l.hit("k", 0)).toBe(true);
    expect(l.hit("k", 1)).toBe(false);
    l.reset("k");
    expect(l.hit("k", 2)).toBe(true);
  });
});

const OK = { ok: true };
const WRONG = (check: ReturnType<typeof createLoginGuard>, ip: string | null, email: string, n: number, t0 = 0) => {
  let now = t0;
  for (let i = 0; i < n; i++) check.attempt(ip, email, now++);
  return now;
};

describe("createLoginGuard", () => {
  it("lets the first 5 failures through with no delay", () => {
    const g = createLoginGuard();
    for (let i = 0; i < 5; i++) expect(g.attempt(null, "a@example.test", i)).toEqual(OK);
  });

  it("only failures count: a success resets the counter, so 30 logins in 15 minutes are never blocked", () => {
    const g = createLoginGuard();
    for (let i = 0; i < 30; i++) {
      expect(g.attempt("203.0.113.7", "qa@example.test", i * 1_000)).toEqual(OK);
      g.succeed("203.0.113.7", "qa@example.test", i * 1_000);
    }
    expect(g.size()).toBe(0);
  });

  it("a success after four failures starts the next run from zero", () => {
    const g = createLoginGuard();
    WRONG(g, null, "a@example.test", 4);
    g.succeed(null, "a@example.test", 4);
    for (let i = 0; i < 5; i++) expect(g.attempt(null, "a@example.test", 100 + i)).toEqual(OK);
  });

  it("blocks until the delay is over, then allows the next attempt (no lockout)", () => {
    const g = createLoginGuard();
    const t = WRONG(g, null, "a@example.test", 6, 0);
    expect(g.attempt(null, "a@example.test", t)).toEqual({ ok: false, retryAfter: 1 });
    expect(g.attempt(null, "a@example.test", t + 1_500)).toEqual(OK);
    g.succeed(null, "a@example.test", t + 1_500);
    expect(g.attempt(null, "a@example.test", t + 1_600)).toEqual(OK);
  });

  it("progressive delay after the 5th failure: 1, 2, 4, 8, 16 s, then a 30 s cap; blocked attempts aren't counted", () => {
    const g = createLoginGuard();
    let now = WRONG(g, null, "a@example.test", 5, 0);
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) {
      expect(g.attempt(null, "a@example.test", now)).toEqual(OK);
      const blocked = g.attempt(null, "a@example.test", now);
      if (blocked.ok || "invalid" in blocked) throw new Error("expected a delay");
      expect(g.attempt(null, "a@example.test", now)).toEqual(blocked);
      delays.push(blocked.retryAfter);
      now += blocked.retryAfter * 1_000;
    }
    expect(delays).toEqual([1, 2, 4, 8, 16, 30, 30]);
  });

  it("a stranger's failures never lock the owner out: after the delay the owner's attempt runs", () => {
    const g = createLoginGuard();
    const t = WRONG(g, null, "victim@example.test", 40, 0);
    const blocked = g.attempt(null, "victim@example.test", t);
    expect(blocked).toMatchObject({ ok: false });
    expect(g.attempt(null, "victim@example.test", t + 30_001)).toEqual(OK);
  });

  it("failures expire 15 minutes after the last one", () => {
    const g = createLoginGuard();
    const t = WRONG(g, null, "a@example.test", 8, 0);
    expect(g.attempt(null, "a@example.test", t + 15 * 60_000 + 1)).toEqual(OK);
  });

  it("without a trusted IP the delay is per email however the request is dressed up", () => {
    const g = createLoginGuard();
    const t = WRONG(g, null, "victim@example.test", 6);
    expect(g.attempt(null, "Victim@Example.test", t)).toMatchObject({ ok: false });
    expect(g.attempt(null, "someone-else@example.test", t)).toEqual(OK);
  });

  it("with a trusted IP the delay is per email and IP", () => {
    const g = createLoginGuard();
    const t = WRONG(g, "203.0.113.7", "a@example.test", 6);
    expect(g.attempt("203.0.113.7", "a@example.test", t)).toMatchObject({ ok: false });
    expect(g.attempt("203.0.113.8", "a@example.test", t)).toEqual(OK);
  });

  it("parallel attempts can't beat the delay: each is counted when it starts", () => {
    const g = createLoginGuard();
    let allowed = 0;
    for (let i = 0; i < 1_000; i++) if (g.attempt(null, "a@example.test", 0).ok) allowed++;
    expect(allowed).toBe(6);
  });

  it("stores no key for a 1 MB email and says the input is invalid", () => {
    const g = createLoginGuard();
    const huge = `${"a".repeat(1_000_000)}@example.test`;
    expect(g.attempt(null, huge, 0)).toEqual({ ok: false, invalid: true });
    expect(g.attempt("203.0.113.7", huge, 0)).toEqual({ ok: false, invalid: true });
    g.succeed(null, huge, 0);
    expect(g.size()).toBe(0);
  });

  it("memory stays flat: 10,000 distinct failing attempts never exceed the hard caps", () => {
    const caps = { delayEntries: 1_000, coldEntries: 1_000, pinnedEntries: 1_000 };
    const g = createLoginGuard(caps);
    let afterHalf = 0;
    for (let i = 0; i < 10_000; i++) {
      g.attempt(`198.51.100.${i % 250}`, `user${i}@example.test`, i);
      if (i === 4_999) afterHalf = g.size();
    }
    expect(afterHalf).toBe(2_000);
    expect(g.size()).toBe(2_000);
    expect(g.sizes()).toEqual({ delays: 1_000, cold: 1_000, pinned: 0 });
  });

  it("every store stays within its cap whether the sprayed emails fail once or many times", () => {
    const g = createLoginGuard({ delayEntries: 50, coldEntries: 20, pinnedEntries: 30 });
    for (let i = 0; i < 200; i++) g.attempt(null, `once${i}@example.test`, i);
    expect(g.sizes().cold).toBeLessThanOrEqual(20);
    for (let i = 0; i < 200; i++) for (let j = 0; j < 7; j++) g.attempt(`10.0.${i % 250}.${j}`, `many${i}@example.test`, 1_000 + i * 10 + j);
    const sizes = g.sizes();
    expect(sizes.delays).toBeLessThanOrEqual(50);
    expect(sizes.cold).toBeLessThanOrEqual(20);
    expect(sizes.pinned).toBeLessThanOrEqual(30);
    expect(sizes.pinned).toBeGreaterThan(0);
  });
});

const DAY = 24 * 60 * 60_000;
const QUARTER = 15 * 60_000;

/** Attacker without a trusted IP polls `email` every `everyMs` and retries at once when allowed; returns the allowed times. */
function poll(g: ReturnType<typeof createLoginGuard>, email: string, everyMs: number, durationMs: number, t0 = 0, ip: string | null = null): number[] {
  const allowed: number[] = [];
  for (let t = t0; t < t0 + durationMs; t += everyMs) if (g.attempt(ip, email, t).ok) allowed.push(t);
  return allowed;
}

/** Drives `n` allowed attempts on one account from n different trusted IPs, so only the account ceiling can stop it. */
function failFrom(g: ReturnType<typeof createLoginGuard>, email: string, n: number, t0: number): number {
  for (let i = 0; i < n; i++) expect(g.attempt(`192.0.2.${i % 250}.${i}`, email, t0 + i).ok).toBe(true);
  return t0 + n;
}

describe("daily ceiling per account", () => {
  it("a poller at 2/s for the full 24 h window gets about 190 guesses: 100, then one per 15 minutes", () => {
    const g = createLoginGuard();
    const allowed = poll(g, "victim@example.test", 500, DAY);
    expect(allowed.length).toBeGreaterThanOrEqual(100);
    expect(allowed.length).toBeLessThanOrEqual(100 + 96);
    for (let i = 100; i < allowed.length; i++) expect((allowed[i] ?? 0) - (allowed[i - 1] ?? 0)).toBeGreaterThanOrEqual(QUARTER);
  });

  it("a poller at 20/s for the first hour gets at most 102 guesses", () => {
    const g = createLoginGuard();
    expect(poll(g, "victim@example.test", 50, 60 * 60_000).length).toBeLessThanOrEqual(102);
  });

  it("the ceiling is per account whatever the IP: 5 trusted IPs polling for an hour share one budget", () => {
    const g = createLoginGuard();
    const allowed: number[] = [];
    for (let t = 0; t < 60 * 60_000; t += 500) {
      for (let k = 0; k < 5; k++) if (g.attempt(`198.51.100.${k}`, "victim@example.test", t).ok) allowed.push(t);
    }
    expect(allowed.length).toBeLessThanOrEqual(106);
    expect(allowed.length).toBeGreaterThanOrEqual(100);
  });

  it("the 100th attempt is followed by a block of 15 minutes, even from a fresh IP", () => {
    const g = createLoginGuard();
    const t = failFrom(g, "victim@example.test", 100, 0);
    const blocked = g.attempt("203.0.113.250", "victim@example.test", t);
    if (blocked.ok || "invalid" in blocked) throw new Error("expected a block");
    expect(blocked.retryAfter).toBeGreaterThanOrEqual(15 * 60 - 1);
    expect(g.attempt("203.0.113.250", "victim@example.test", t + QUARTER + 1).ok).toBe(true);
  });

  it("the window ends after 24 h and the account starts again", () => {
    const g = createLoginGuard();
    failFrom(g, "victim@example.test", 100, 0);
    expect(g.attempt(null, "victim@example.test", DAY + 1_000)).toEqual(OK);
  });

  it("a success undoes only its own attempt, so logins that succeed never use up the day", () => {
    const g = createLoginGuard();
    for (let i = 0; i < 300; i++) {
      const now = i * 1_000;
      expect(g.attempt("203.0.113.7", "qa@example.test", now)).toEqual(OK);
      g.succeed("203.0.113.7", "qa@example.test", now);
    }
    const t = failFrom(g, "qa@example.test", 99, 400_000);
    expect(g.attempt("198.51.100.1", "qa@example.test", t)).toEqual(OK);
    g.succeed("198.51.100.1", "qa@example.test", t);
    expect(g.attempt("198.51.100.2", "qa@example.test", t + 1)).toEqual(OK);
    expect(g.attempt("198.51.100.3", "qa@example.test", t + 2)).toMatchObject({ ok: false });
  });

  it("a spray bigger than both caps combined doesn't reset a victim past 5 failures (default caps)", () => {
    const g = createLoginGuard();
    const t = failFrom(g, "victim@example.test", 90, 0);
    for (let i = 0; i < 10_000 + 50_000 + 1; i++) g.attempt(null, `spray${i}@example.test`, t + i);
    const after = t + 60_001;
    let allowed = 0;
    let blockedFor = 0;
    for (let i = 0; i < 12 && !blockedFor; i++) {
      const v = g.attempt(`203.0.113.${i}`, "victim@example.test", after + i);
      if (v.ok) allowed++;
      else if (!("invalid" in v)) blockedFor = v.retryAfter;
    }
    expect(allowed).toBe(10);
    expect(blockedFor).toBeGreaterThanOrEqual(15 * 60 - 1);
  }, 60_000);

  it("the same with small injected caps: cold + 1 spray plus pinned fillers under the pinned cap", () => {
    const g = createLoginGuard({ delayEntries: 100, coldEntries: 100, pinnedEntries: 100 });
    const t = failFrom(g, "victim@example.test", 90, 0);
    for (let i = 0; i < 101; i++) g.attempt(null, `spray${i}@example.test`, t + i);
    for (let i = 0; i < 50; i++) for (let j = 0; j < 6; j++) g.attempt(`10.1.${j}.${i}`, `heavy${i}@example.test`, t + 1_000 + i * 10 + j);
    let allowed = 0;
    let blockedFor = 0;
    for (let i = 0; i < 12 && !blockedFor; i++) {
      const v = g.attempt(`203.0.113.${i}`, "victim@example.test", t + 10_000 + i);
      if (v.ok) allowed++;
      else if (!("invalid" in v)) blockedFor = v.retryAfter;
    }
    expect(allowed).toBe(10);
    expect(blockedFor).toBeGreaterThanOrEqual(15 * 60 - 1);
  });
});

describe("createSignupGuard", () => {
  it("limits per trusted IP, and globally when the IP can't be trusted", () => {
    const check = createSignupGuard();
    for (let i = 0; i < 20; i++) expect(check("203.0.113.7", i).ok).toBe(true);
    expect(check("203.0.113.7", 21).ok).toBe(false);
    for (let i = 0; i < 300; i++) expect(check(null, i).ok).toBe(true);
    expect(check(null, 301).ok).toBe(false);
  });
});
