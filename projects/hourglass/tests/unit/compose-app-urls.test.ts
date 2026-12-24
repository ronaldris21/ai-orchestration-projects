import { describe, expect, it } from "vitest";
import { APP_URLS } from "../../scripts/lib/app-urls";
import { loadComposeServices } from "./helpers/compose-yaml";

// CLK-181: each app container is configured under its own URL by constants in compose, not by an env file. The app
// refuses every request under another Host, so a wrong value here locks the environment out. Production is published on
// both loopback families: browsers dial [::1] first for `*.localhost`, and a published port can't be shared, so our
// container holds the address no other process may take. The infra files are parsed in-process (CLK-131 bans running
// `docker compose config`, which prints the env files' secrets).
const all = loadComposeServices().services;

const EXPECTED = { "app-dev": APP_URLS.development, "app-test": APP_URLS.testing, "app-prod": APP_URLS.production } as const;

const environmentOf = (name: string) => (all[name]?.environment ?? {}) as Record<string, string>;

describe("compose app URLs", () => {
  it.each(Object.entries(EXPECTED))("%s serves under %s (APP_URL and BETTER_AUTH_URL)", (name, url) => {
    expect(environmentOf(name)).toMatchObject({ APP_URL: url, BETTER_AUTH_URL: url });
  });

  it("no environment is configured under a subdomain of the production name", () => {
    for (const name of Object.keys(EXPECTED)) {
      const host = new URL(environmentOf(name).APP_URL ?? "http://missing.invalid").hostname;
      expect(host.endsWith(".hourglass.localhost"), name).toBe(false);
    }
  });

  it("app-prod publishes container port 3000 on 127.0.0.1:3200 and [::1]:3200, and nothing else", () => {
    expect([...((all["app-prod"]?.ports ?? []) as string[])].sort()).toEqual(["127.0.0.1:3200:3000", "[::1]:3200:3000"]);
  });
});
