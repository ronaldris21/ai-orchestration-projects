import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROJECT_ROOT } from "../../scripts/lib/env";

// CLK-71: app containers rotate their json-file logs. The db services stay unchanged until CLK-68's recreate window.
const infra = join(PROJECT_ROOT, "infra");
const ready = spawnSync("docker", ["compose", "version"]).status === 0;

type Service = { logging?: { driver?: string; options?: Record<string, string> }; environment?: Record<string, string | null> | string[] };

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

describe.skipIf(!ready)("compose logging", () => {
  const all = ready ? services() : {};

  it.each(["app-test", "app-prod", "app-dev"])("%s rotates its json-file log at 10m x 5", (name) => {
    expect(all[name]?.logging).toEqual({ driver: "json-file", options: { "max-size": "10m", "max-file": "5" } });
  });

  it.each(["db-dev", "db-test", "db-prod"])("%s has no logging key (db rotation rides with CLK-68)", (name) => {
    expect(all[name]).toBeDefined();
    expect(all[name]).not.toHaveProperty("logging");
  });

  // CLK-168: the CSP mode comes from the image's per-APP_ENV table (src/lib/csp.ts). A compose setting would not roll back with the image.
  it.each(["app-test", "app-prod", "app-dev"])("%s does not set HOURGLASS_CSP", (name) => {
    expect(all[name]).toBeDefined();
    const env = all[name]?.environment ?? {};
    const keys = Array.isArray(env) ? env.map((entry) => entry.split("=")[0]) : Object.keys(env);
    expect(keys).not.toContain("HOURGLASS_CSP");
    expect(keys).toContain("APP_ENV");
  });
});
