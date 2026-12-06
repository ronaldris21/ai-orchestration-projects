import { describe, expect, it } from "vitest";
import { initials } from "./initials";

describe("initials", () => {
  it("uses the first and last word", () => {
    expect(initials("Ana María Ruiz")).toBe("AR");
    expect(initials("hourglass")).toBe("H");
    expect(initials("  ")).toBe("?");
  });
});
