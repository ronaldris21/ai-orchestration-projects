import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_URLS } from "../../scripts/lib/app-urls";
import { PROJECT_ROOT } from "../../scripts/lib/env";

// CLK-181: each app container is configured under its own URL by constants in compose, not by an env file. The app
// refuses every request under another Host, so a wrong value here locks the environment out. Production is published on
// both loopback families: browsers dial [::1] first for `*.localhost`, and a published port can't be shared, so our
// container holds the address no other process may take.
const infra = join(PROJECT_ROOT, "infra");
const ready = spawnSync("docker", ["compose", "version"]).status === 0;

type Port = { host_ip?: string; published?: string | number; target?: number };
type Service = { environment?: Record<string, string>; ports?: Port[] };

function services(): Record<string, Service> {
  const r = spawnSync(
    "docker",
    [
      "compose", "-f", join(infra, "docker-compose.yml"), "-f", join(infra, "docker-compose.app-dev.yml"),
      "--profile", "app", "--profile", "app-dev", "config", "--format", "json", "--no-env-resolution", "--no-interpolate",
    ],
    { encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(`docker compose config failed: ${r.stderr.slice(0, 300)}`);
  return (JSON.parse(r.stdout) as { services: Record<string, Service> }).services;
}

const EXPECTED = { "app-dev": APP_URLS.development, "app-test": APP_URLS.testing, "app-prod": APP_URLS.production } as const;

describe.skipIf(!ready)("compose app URLs", () => {
  const all = ready ? services() : {};

  it.each(Object.entries(EXPECTED))("%s serves under %s (APP_URL and BETTER_AUTH_URL)", (name, url) => {
    expect(all[name]?.environment).toMatchObject({ APP_URL: url, BETTER_AUTH_URL: url });
  });

  it("no environment is configured under a subdomain of the production name", () => {
    for (const name of Object.keys(EXPECTED)) {
      const host = new URL(all[name]?.environment?.APP_URL ?? "http://missing.invalid").hostname;
      expect(host.endsWith(".hourglass.localhost"), name).toBe(false);
    }
  });

  it("app-prod publishes container port 3000 on 127.0.0.1:3200 and [::1]:3200, and nothing else", () => {
    const bindings = (all["app-prod"]?.ports ?? []).map((p) => `${p.host_ip}|${p.published}|${p.target}`).sort();
    expect(bindings).toEqual(["127.0.0.1|3200|3000", "::1|3200|3000"]);
  });
});
