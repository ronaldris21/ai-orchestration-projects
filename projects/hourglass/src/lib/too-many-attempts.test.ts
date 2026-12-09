import { describe, expect, it } from "vitest";
import { tooManyAttempts } from "./too-many-attempts";

describe("tooManyAttempts", () => {
  it("says one second in the singular", () => {
    expect(tooManyAttempts(1)).toBe("Too many failed attempts. Try again in 1 second.");
  });

  it("stays in seconds below two minutes", () => {
    expect(tooManyAttempts(119)).toBe("Too many failed attempts. Try again in 119 seconds.");
  });

  it("switches to whole minutes from 120 seconds, rounding up", () => {
    expect(tooManyAttempts(120)).toBe("Too many failed attempts. Try again in 2 minutes.");
    expect(tooManyAttempts(121)).toBe("Too many failed attempts. Try again in 3 minutes.");
  });

  it("never reports less than one second", () => {
    expect(tooManyAttempts(0)).toBe("Too many failed attempts. Try again in 1 second.");
  });
});
