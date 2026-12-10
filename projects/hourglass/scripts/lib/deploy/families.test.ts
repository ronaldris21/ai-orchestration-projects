import { describe, expect, it } from "vitest";
import { familyMismatch } from "./families";

describe("familyMismatch", () => {
  it("is null when every family reports the same version", () => {
    expect(familyMismatch(["200 ok db=ok version=abc123 x", "200 ok db=ok version=abc123 y"])).toBeNull();
  });

  it("names both versions when they differ", () => {
    expect(familyMismatch(["200 ok version=abc123", "200 ok version=def456"])).toMatch(/abc123 vs def456/);
  });

  it("counts a family that is down as a mismatch", () => {
    expect(familyMismatch(["200 ok version=abc123", "down"])).toMatch(/abc123 vs none/);
  });
});
