import { readdirSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";
import { INFRA, type Obj, loadComposeServices, loadInfra, servicesOf } from "./helpers/compose-yaml";

// CLK-71, CLK-481: every service's json-file log has a fixed size. The test reads every compose file under infra/, also
// one added later (CLK-101 brings infra/prod/compose.yml), so nobody has to remember to list a new service here.
// CLK-131: the infra files are parsed in-process (anchors and merge keys resolved), never through `docker compose`.
const all = loadComposeServices().services;
const ROTATION = { driver: "json-file", options: { "max-size": "10m", "max-file": "5" } };

/** `file:service` that may go without, and until when. An entry whose service has a logging key, or is gone, fails. */
const WITHOUT: Record<string, string> = {
  "docker-compose.yml:db-prod": "CLK-101's cutover creates its container; until then the block is pinned",
};

const files = readdirSync(INFRA, { recursive: true, encoding: "utf8" }).filter((file) => /compose.*\.ya?ml$/.test(basename(file)));
const everyService = new Map<string, Obj>(
  files.flatMap((file) => {
    const { js, problems } = loadInfra(file);
    if (problems.length) throw new Error(`${file}: ${problems.join("; ")}`);
    return Object.entries(servicesOf(js)).map(([name, service]): [string, Obj] => [`${file}:${name}`, service]);
  }),
);

describe("compose logging", () => {
  it("finds the services of both compose files", () => {
    expect([...everyService.keys()]).toEqual(
      expect.arrayContaining(["docker-compose.yml:db-dev", "docker-compose.yml:db-test", "docker-compose.app-dev.yml:app-dev"]),
    );
  });

  it.each([...everyService.keys()].filter((key) => !(key in WITHOUT)))("%s rotates its json-file log at 10m x 5", (key) => {
    expect(everyService.get(key)?.logging).toEqual(ROTATION);
  });

  it.each(Object.entries(WITHOUT))("%s is still an exception: %s", (key) => {
    expect(everyService.get(key), `${key} is not in infra/: drop it from WITHOUT`).toBeDefined();
    expect(everyService.get(key), `${key} has a logging key now: drop it from WITHOUT`).not.toHaveProperty("logging");
  });

  it.each(["app-test", "app-prod", "app-dev"])("%s rotates its json-file log at 10m x 5", (name) => {
    expect(all[name]?.logging).toEqual(ROTATION);
  });

  // CLK-168: the CSP mode comes from the image's per-APP_ENV table (src/lib/csp.ts). A compose setting would not roll back with the image.
  it.each(["app-test", "app-prod", "app-dev"])("%s does not set HOURGLASS_CSP", (name) => {
    expect(all[name]).toBeDefined();
    const env = (all[name]?.environment ?? {}) as Record<string, unknown> | string[];
    const keys = Array.isArray(env) ? env.map((entry) => entry.split("=")[0]) : Object.keys(env);
    expect(keys).not.toContain("HOURGLASS_CSP");
    expect(keys).toContain("APP_ENV");
  });
});
