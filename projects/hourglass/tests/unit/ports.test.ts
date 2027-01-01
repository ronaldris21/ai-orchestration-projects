// Enforces class `port-written-twice`: src/config/ports.ts is where a product's ports are written, and what Docker
// publishes agrees with it. It names no number, so it holds for a product with other ports and fewer environments.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PORTS } from "../../src/config/ports";
import { INFRA, loadInfra, servicesOf } from "./helpers/compose-yaml";

const root = join(import.meta.dirname, "../..");

/** The port each service stands on. A service that publishes a port and is not here has no place in PORTS yet. */
const PORT_OF: Record<string, number> = {
  "db-dev": PORTS.db.development,
  "db-test": PORTS.db.testing,
  "db-prod": PORTS.db.production,
  "app-dev": PORTS.app.development,
  "app-test": PORTS.app.testing,
  "app-prod": PORTS.app.production,
};

/** `<service> <host port>` for every port that a compose file publishes, e.g. from "127.0.0.1:5000:5432". */
const published = readdirSync(INFRA)
  .filter((file) => /^docker-compose.*\.ya?ml$/.test(file))
  .flatMap((file) => Object.entries(servicesOf(loadInfra(file).js)))
  .flatMap(([service, def]) => ((def.ports ?? []) as unknown[]).map((entry) => ({ service, port: Number(/:(\d+):\d+$/.exec(String(entry))?.[1]) })));

describe("src/config/ports.ts", () => {
  it("has the port of every service that the compose files publish", () => {
    expect(published.map((p) => p.service)).toEqual(expect.arrayContaining(["db-dev", "db-test"]));
    for (const { service, port } of published) expect(port, service).toBe(PORT_OF[service]);
  });

  it("gives each database, each app and the previews a port of its own", () => {
    const { from, to } = PORTS.previews;
    const single = [...Object.values(PORTS.db), ...Object.values(PORTS.app)];
    expect(new Set(single).size).toBe(single.length);
    expect(from).toBeLessThan(to);
    expect(single.filter((port) => port >= from && port <= to)).toEqual([]);
  });

  it("has the port `pnpm dev` serves on", () => {
    const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(new Set(scripts.dev?.match(/\d{4,5}/g))).toEqual(new Set([String(PORTS.app.devServer)]));
  });

  it("imports nothing, so any script or guard can read it", () => {
    expect(readFileSync(join(root, "src/config/ports.ts"), "utf8")).not.toMatch(/\b(import|require)\b|\bfrom\s+["']/);
  });
});
