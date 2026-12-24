import { describe, expect, it } from "vitest";
import { initials } from "./initials";

describe("initials", () => {
  it.each([
    ["Sam Okafor", "SO"],
    ["ana maría de la cruz", "AC"],
    ["Prince", "P"],
    ["  ", "?"],
    ["🦊 Fox", "🦊F"],
  ])("of %j are %s", (name, expected) => {
    expect(initials(name)).toBe(expected);
  });
});
