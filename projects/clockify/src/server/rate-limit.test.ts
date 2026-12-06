import { describe, expect, it } from "vitest";
import { createLimiter, loginKey } from "./rate-limit";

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
