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
      g.succeed("203.0.113.7", "qa@example.test");
    }
    expect(g.size()).toBe(0);
  });

  it("a success after four failures starts the next run from zero", () => {
    const g = createLoginGuard();
    WRONG(g, null, "a@example.test", 4);
    g.succeed(null, "a@example.test");
    for (let i = 0; i < 5; i++) expect(g.attempt(null, "a@example.test", 100 + i)).toEqual(OK);
  });

  it("blocks until the delay is over, then allows the next attempt (no lockout)", () => {
    const g = createLoginGuard();
    const t = WRONG(g, null, "a@example.test", 6, 0);
    expect(g.attempt(null, "a@example.test", t)).toEqual({ ok: false, retryAfter: 1 });
    expect(g.attempt(null, "a@example.test", t + 1_500)).toEqual(OK);
    g.succeed(null, "a@example.test");
    expect(g.attempt(null, "a@example.test", t + 1_600)).toEqual(OK);
  });

  it("progressive delay after the 5th failure: 1, 2, 4, 8, 16 s, then a 30 s cap; blocked attempts aren't counted", () => {
    const g = createLoginGuard();
    let now = WRONG(g, null, "a@example.test", 5, 0);
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) {
      expect(g.attempt(null, "a@example.test", now)).toEqual(OK);
      const blocked = g.attempt(null, "a@example.test", now);
      if (blocked.ok) throw new Error("expected a delay");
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

  it("stores no key for a 1 MB email", () => {
    const g = createLoginGuard();
    const huge = `${"a".repeat(1_000_000)}@example.test`;
    expect(g.attempt(null, huge, 0)).toMatchObject({ ok: false });
    expect(g.attempt("203.0.113.7", huge, 0)).toMatchObject({ ok: false });
    g.succeed(null, huge);
    expect(g.size()).toBe(0);
  });

  it("memory stays flat: 10,000 distinct failing attempts never exceed the hard cap", () => {
    const g = createLoginGuard({ maxEntries: 1_000 });
    let afterHalf = 0;
    for (let i = 0; i < 10_000; i++) {
      g.attempt(`198.51.100.${i % 250}`, `user${i}@example.test`, i);
      if (i === 4_999) afterHalf = g.size();
    }
    expect(afterHalf).toBe(1_000);
    expect(g.size()).toBe(1_000);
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
