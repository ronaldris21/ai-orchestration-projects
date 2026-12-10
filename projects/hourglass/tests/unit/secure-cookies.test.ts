import { describe, expect, it } from "vitest";
import { usesSecureCookies } from "@/server/auth";

describe("usesSecureCookies", () => {
  it.each([
    ["only BETTER_AUTH_URL is https", { BETTER_AUTH_URL: "https://app.example.test" }, true],
    ["only APP_URL is https", { APP_URL: "https://app.example.test" }, true],
    ["BETTER_AUTH_URL is http and APP_URL is https: the first wins", { BETTER_AUTH_URL: "http://localhost:3000", APP_URL: "https://app.example.test" }, false],
    ["both are http", { BETTER_AUTH_URL: "http://localhost:3000", APP_URL: "http://localhost:3000" }, false],
    ["neither is set", {}, false],
  ])("%s", (_label, env, expected) => {
    expect(usesSecureCookies(env)).toBe(expected);
  });
});
