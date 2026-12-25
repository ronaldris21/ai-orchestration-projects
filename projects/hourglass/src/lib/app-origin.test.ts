import { describe, expect, it } from "vitest";
import { allowedHosts, appBaseUrl, LEGACY_COOKIE_NAMES, ownOrigin, sessionCookiePrefix, trustedOrigins } from "./app-origin";

describe("sessionCookiePrefix", () => {
  it.each(["production", "testing", "e2e", "development", "preview"])("%s maps to hourglass-%s", (env) => {
    expect(sessionCookiePrefix(env)).toBe(`hourglass-${env}`);
  });

  it.each([undefined, "", "Prod;x", "PRODUCTION", "9lives", "a".repeat(33), "has space", "a.b"])("%j maps to hourglass-unknown", (env) => {
    expect(sessionCookiePrefix(env)).toBe("hourglass-unknown");
  });

  it("never yields a legacy cookie prefix", () => {
    for (const env of ["production", "testing", "e2e", undefined]) expect(sessionCookiePrefix(env)).not.toBe("hourglass");
  });
});

describe("appBaseUrl", () => {
  it("prefers BETTER_AUTH_URL over APP_URL", () => {
    expect(appBaseUrl({ BETTER_AUTH_URL: "http://hourglass.localhost:3200", APP_URL: "http://localhost:3000" })?.origin).toBe("http://hourglass.localhost:3200");
  });

  it("falls back to APP_URL", () => {
    expect(appBaseUrl({ APP_URL: "http://localhost:3100" })?.origin).toBe("http://localhost:3100");
  });

  it.each([{}, { APP_URL: "" }, { APP_URL: "not a url" }])("is null for %j", (env) => {
    expect(appBaseUrl(env)).toBeNull();
  });
});

describe("allowedHosts and trustedOrigins", () => {
  it("a named base allows only itself", () => {
    const base = new URL("http://hourglass.localhost:3200");
    expect(allowedHosts(base)).toEqual(["hourglass.localhost:3200"]);
    expect(trustedOrigins(base)).toEqual(["http://hourglass.localhost:3200"]);
  });

  it.each([
    ["http://localhost:3100", ["localhost:3100", "127.0.0.1:3100", "[::1]:3100"]],
    ["http://127.0.0.1:3301", ["127.0.0.1:3301", "localhost:3301", "[::1]:3301"]],
  ])("a loopback base %s allows its twins on the same port", (url, hosts) => {
    expect(allowedHosts(new URL(url)).sort()).toEqual([...hosts].sort());
  });

  it("trustedOrigins of a loopback base keeps the base's scheme", () => {
    expect(trustedOrigins(new URL("http://localhost:3100"))).toContain("http://127.0.0.1:3100");
  });

  it("null base trusts nothing", () => {
    expect(trustedOrigins(null)).toEqual([]);
  });
});

describe("ownOrigin", () => {
  const named = { BETTER_AUTH_URL: "http://hourglass.localhost:3200" };

  it("is true for the origin the app is served on, and for the twins of a loopback one", () => {
    expect(ownOrigin("http://hourglass.localhost:3200", named)).toBe(true);
    expect(ownOrigin("http://127.0.0.1:3100", { APP_URL: "http://localhost:3100" })).toBe(true);
  });

  it.each([
    null,
    "",
    "null",
    "http://hourglass.localhost:3100",
    "https://hourglass.localhost:3200",
    "http://localhost:3200",
    "http://hourglass.localhost:3200.evil.test",
    "http://hourglass.localhost:3200/",
    "http://hourglass.localhost:3200, http://evil.test",
  ])("is false for %j", (origin) => {
    expect(ownOrigin(origin, named)).toBe(false);
  });

  it("is false for everything when the app does not know its own address", () => {
    expect(ownOrigin("http://localhost:3000", {})).toBe(false);
  });
});

describe("LEGACY_COOKIE_NAMES", () => {
  it("lists the three cookies the unprefixed config set", () => {
    expect([...LEGACY_COOKIE_NAMES]).toEqual(["hourglass.session_token", "hourglass.session_data", "hourglass.dont_remember"]);
  });
});
