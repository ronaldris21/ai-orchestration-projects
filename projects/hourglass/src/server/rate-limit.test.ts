import { describe, expect, it } from "vitest";
import { createLimiter, createLoginGuard, createSignupGuard, loginKey } from "./rate-limit";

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

describe("loginKey", () => {
  it("normalises the email so case and spaces don't dodge the limit", () => {
    expect(loginKey("1.2.3.4", "  Ana@Example.TEST ")).toBe(loginKey("1.2.3.4", "ana@example.test"));
  });
});

describe("createLoginGuard", () => {
  it("without a trusted IP, allows 10 attempts per email however the request is dressed up", () => {
    const check = createLoginGuard();
    for (let i = 0; i < 10; i++) expect(check(null, "victim@example.test", i).ok).toBe(true);
    expect(check(null, "Victim@Example.test", 11)).toMatchObject({ ok: false });
    expect(check(null, "someone-else@example.test", 12).ok).toBe(true);
  });

  it("with trusted IPs, rotating them still hits the per-email cap of 30", () => {
    const check = createLoginGuard();
    let allowed = 0;
    for (let i = 0; i < 100; i++) if (check(`198.51.100.${i}`, "victim@example.test", i).ok) allowed++;
    expect(allowed).toBe(30);
  });

  it("with a trusted IP, one IP gets 10 tries per email", () => {
    const check = createLoginGuard();
    for (let i = 0; i < 10; i++) expect(check("203.0.113.7", "a@example.test", i).ok).toBe(true);
    expect(check("203.0.113.7", "a@example.test", 11).ok).toBe(false);
    expect(check("203.0.113.8", "a@example.test", 12).ok).toBe(true);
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
