import { describe, expect, it } from "vitest";
import vitestConfig from "../../vitest.config";
import { TEST_POOL_MAX } from "./test-pools";

describe("integration workers cap their database pool", () => {
  it("the cap is below the production pool of 10", () => {
    expect(TEST_POOL_MAX.integration).toBeLessThan(10);
  });

  it("every vitest integration worker gets DB_POOL_MAX", () => {
    const integration = vitestConfig.test?.projects?.find((p) => typeof p === "object" && p !== null && "test" in p && p.test?.name === "integration");
    expect((integration as { test: { env?: Record<string, string> } }).test.env?.DB_POOL_MAX).toBe(String(TEST_POOL_MAX.integration));
  });
});
