import { describe, expect, it } from "vitest";
import { APP_URLS, loopbackProbe, NAMED_APP_HOSTNAMES } from "./app-urls";

describe("APP_URLS", () => {
  it("puts only production under a name of its own", () => {
    expect([...NAMED_APP_HOSTNAMES]).toEqual(["hourglass.localhost"]);
    expect(new URL(APP_URLS.production).hostname).toBe("hourglass.localhost");
  });

  it("never configures an environment under a subdomain of the production name", () => {
    for (const url of Object.values(APP_URLS)) expect(new URL(url).hostname.endsWith(".hourglass.localhost")).toBe(false);
  });
});

describe("loopbackProbe", () => {
  it.each([
    ["http://hourglass.localhost:3200", "http://127.0.0.1:3200/"],
    ["http://localhost:3100/api/health", "http://127.0.0.1:3100/api/health"],
    ["http://[::1]:3200", "http://127.0.0.1:3200/"],
  ])("%s is dialed as %s", (url, probe) => {
    expect(loopbackProbe(url).href).toBe(probe);
  });
});
