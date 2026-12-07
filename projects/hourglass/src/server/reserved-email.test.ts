import { describe, expect, it } from "vitest";
import { isReservedTestEmail, refuseReservedEmail, reservedEmailsAllowed } from "./reserved-email";

describe("isReservedTestEmail", () => {
  it.each([
    "a@x.test",
    "a@X.TEST",
    "a@sandbox.hourglass.test",
    "a@test",
    "a@x.test.",
    "a@x.test..",
    "a@ｘ.ｔｅｓｔ",
    "a@x。test",
    "a@x．ｔｅｓｔ",
    '"a@b"@x.test',
    "a@",
    "nodomain",
    "a@exa mple.com",
  ])("reserves %s", (email) => {
    expect(isReservedTestEmail(email)).toBe(true);
  });

  it.each(["a@example.com", "a@x.testing", "a@test.com", "a@x.test.com", "a@tеst", "a@xn--bcher-kva.ch"])("accepts %s", (email) => {
    expect(isReservedTestEmail(email)).toBe(false);
  });
});

describe("reservedEmailsAllowed", () => {
  it.each(["development", "testing", "e2e", "preview", "rehearsal"])("allows %s", (APP_ENV) => {
    expect(reservedEmailsAllowed({ APP_ENV })).toBe(true);
  });

  it.each(["production", "Production", "build", "ci-standin", ""])("refuses %j", (APP_ENV) => {
    expect(reservedEmailsAllowed({ APP_ENV })).toBe(false);
  });

  it("refuses when APP_ENV is unset", () => {
    expect(reservedEmailsAllowed({})).toBe(false);
  });
});

describe("refuseReservedEmail", () => {
  it("refuses a .test address in production and allows it in testing", () => {
    expect(refuseReservedEmail("a@x.test", { APP_ENV: "production" })).toBe(true);
    expect(refuseReservedEmail("a@x.test", { APP_ENV: "testing" })).toBe(false);
  });

  it("never refuses an ordinary address", () => {
    expect(refuseReservedEmail("a@example.com", { APP_ENV: "production" })).toBe(false);
  });

  it("reads process.env at call time by default", () => {
    const before = process.env.APP_ENV;
    try {
      process.env.APP_ENV = "production";
      expect(refuseReservedEmail("a@x.test")).toBe(true);
      process.env.APP_ENV = "e2e";
      expect(refuseReservedEmail("a@x.test")).toBe(false);
    } finally {
      if (before === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = before;
    }
  });
});
