import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import vitestConfig from "../../vitest.config";
import { standaloneEnv } from "./server";
import { TEST_POOL_MAX } from "./test-pools";

const root = join(import.meta.dirname, "..", "..");

describe("test runs cap their database pools", () => {
  it("the caps are below the production pool of 10", () => {
    for (const cap of Object.values(TEST_POOL_MAX)) expect(cap).toBeLessThan(10);
  });

  it("every vitest integration worker gets DB_POOL_MAX", () => {
    const integration = vitestConfig.test?.projects?.find((p) => typeof p === "object" && p !== null && "test" in p && p.test?.name === "integration");
    expect((integration as { test: { env?: Record<string, string> } }).test.env?.DB_POOL_MAX).toBe(String(TEST_POOL_MAX.integration));
  });

  it("the standalone server that e2e, preview and visual start gets DB_POOL_MAX", () => {
    const env = standaloneEnv({ databaseUrl: "postgres://x/y", appEnv: "e2e" }, "http://127.0.0.1:3300");
    expect(env.DB_POOL_MAX).toBe(String(TEST_POOL_MAX.server));
  });

  it("the Playwright run (fixtures and the seeded-login seed child) inherits DB_POOL_MAX from scripts/e2e.ts", () => {
    expect(readFileSync(join(root, "scripts", "e2e.ts"), "utf8")).toMatch(/DB_POOL_MAX: String\(TEST_POOL_MAX\.server\)/);
  });
});
