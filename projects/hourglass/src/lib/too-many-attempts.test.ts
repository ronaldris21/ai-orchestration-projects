import { describe, expect, it } from "vitest";
import { tooMany } from "./too-many-attempts";

describe("tooMany", () => {
  it("says one second in the singular", () => {
    expect(tooMany("failed attempts", 1)).toBe("Too many failed attempts. Try again in 1 second.");
  });

  it("stays in seconds below two minutes", () => {
    expect(tooMany("failed attempts", 119)).toBe("Too many failed attempts. Try again in 119 seconds.");
  });

  it("switches to whole minutes from 120 seconds, rounding up", () => {
    expect(tooMany("failed attempts", 120)).toBe("Too many failed attempts. Try again in 2 minutes.");
    expect(tooMany("failed attempts", 121)).toBe("Too many failed attempts. Try again in 3 minutes.");
  });

  it("never reports less than one second", () => {
    expect(tooMany("failed attempts", 0)).toBe("Too many failed attempts. Try again in 1 second.");
  });

  it("names what was refused", () => {
    expect(tooMany("sign-up attempts", 30)).toBe("Too many sign-up attempts. Try again in 30 seconds.");
  });
});
