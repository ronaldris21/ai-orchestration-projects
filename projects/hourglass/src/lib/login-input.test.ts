import { describe, expect, it } from "vitest";
import { EMAIL_MAX, PASSWORD_MAX, parseLoginInput } from "./login-input";

describe("parseLoginInput", () => {
  it("trims and lowercases a valid email", () => {
    expect(parseLoginInput("  Ana@Example.TEST ", "correct-horse-42")).toEqual({ email: "ana@example.test", password: "correct-horse-42" });
  });

  it("rejects a 1 MB email without lowercasing or matching it", () => {
    expect(parseLoginInput(`${"a".repeat(1_000_000)}@example.test`, "correct-horse-42")).toBeNull();
  });

  it("accepts an email of exactly 254 characters and rejects 255", () => {
    const at = (n: number) => `${"a".repeat(n - "@example.test".length)}@example.test`;
    expect(parseLoginInput(at(EMAIL_MAX), "pw")).not.toBeNull();
    expect(parseLoginInput(at(EMAIL_MAX + 1), "pw")).toBeNull();
  });

  it("rejects a malformed email and an empty one", () => {
    for (const bad of ["", "   ", "no-at-sign", "a@b", "a b@example.test", "@example.test"]) expect(parseLoginInput(bad, "pw")).toBeNull();
  });

  it("rejects an empty password and one over the 128-character maximum", () => {
    expect(parseLoginInput("a@example.test", "")).toBeNull();
    expect(parseLoginInput("a@example.test", "x".repeat(PASSWORD_MAX))).not.toBeNull();
    expect(parseLoginInput("a@example.test", "x".repeat(PASSWORD_MAX + 1))).toBeNull();
    expect(parseLoginInput("a@example.test", "x".repeat(1_000_000))).toBeNull();
  });
});
