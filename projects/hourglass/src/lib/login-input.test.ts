import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { EMAIL_MAX, isValidEmail, PASSWORD_MAX, parseLoginInput } from "./login-input";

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

describe("isValidEmail", () => {
  it("refuses the shapes better-auth's own z.email check refuses, so nothing we count goes unhashed", () => {
    for (const bad of ["x!1@y.test", "a@b.c", "a..b@c.de", "a@localhost"]) expect(isValidEmail(bad)).toBe(false);
  });

  it("accepts plus-addressing, hyphenated domains and mixed case", () => {
    for (const good of ["a+b@x-y.io", "Victim@Example.test"]) expect(isValidEmail(good)).toBe(true);
  });

  it("refuses a z.email-valid address of 255 characters", () => {
    const at = (n: number) => `${"a".repeat(n - "@example.test".length)}@example.test`;
    expect(isValidEmail(at(EMAIL_MAX))).toBe(true);
    expect(isValidEmail(at(EMAIL_MAX + 1))).toBe(false);
  });

  it("uses the same zod as better-auth, so the two checks can't drift apart", () => {
    const require = createRequire(import.meta.url);
    const authRequire = createRequire(require.resolve("better-auth"));
    expect(authRequire.resolve("zod")).toBe(require.resolve("zod"));
  });
});
