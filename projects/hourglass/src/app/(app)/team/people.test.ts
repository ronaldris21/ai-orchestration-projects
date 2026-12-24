import { describe, expect, it } from "vitest";
import { expiresIn, initials, matchesPerson } from "./people";

describe("initials", () => {
  it("takes the first letter of the first and last name", () => {
    expect(initials("ada lovelace")).toBe("AL");
    expect(initials("Alexandra Wilhelmina Konstantinopoulou of the Northern Office")).toBe("AO");
    expect(initials("  Sam  ")).toBe("S");
    expect(initials("Éva Ünal")).toBe("ÉÜ");
    expect(initials("")).toBe("");
  });
});

describe("expiresIn", () => {
  const now = new Date("2026-03-09T12:00:00Z");
  const after = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

  it("counts whole days, rounded up", () => {
    expect(expiresIn(after(1), now)).toBe("Expires in 1 day");
    expect(expiresIn(after(25), now)).toBe("Expires in 2 days");
    expect(expiresIn(after(168), now)).toBe("Expires in 7 days");
    expect(expiresIn(after(0), now)).toBe("Expired");
  });
});

describe("matchesPerson", () => {
  const sam = { name: "Sam Okafor", email: "sam@northwind.test" };

  it("matches the name or the email without regard to case", () => {
    expect(matchesPerson(sam, "OKA")).toBe(true);
    expect(matchesPerson(sam, "northwind")).toBe(true);
    expect(matchesPerson(sam, "  ")).toBe(true);
    expect(matchesPerson(sam, "lena")).toBe(false);
  });
});
