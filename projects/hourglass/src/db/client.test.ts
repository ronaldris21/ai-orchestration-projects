import { afterEach, describe, expect, it, vi } from "vitest";
import { POOL_MAX_DEFAULT, clientOptions, poolMax } from "./client";

afterEach(() => vi.unstubAllEnvs());

describe("pool size", () => {
  it("is the production default of 10 when DB_POOL_MAX is not set", () => {
    vi.stubEnv("DB_POOL_MAX", undefined);
    expect(POOL_MAX_DEFAULT).toBe(10);
    expect(poolMax()).toBe(10);
    expect(clientOptions().max).toBe(10);
  });

  it("is capped by DB_POOL_MAX", () => {
    vi.stubEnv("DB_POOL_MAX", "3");
    expect(clientOptions().max).toBe(3);
  });

  it("rejects a value that is not an integer from 1 to the default, naming the variable", () => {
    for (const bad of ["0", "11", "2.5", "x", "", "-1"]) {
      vi.stubEnv("DB_POOL_MAX", bad);
      expect(() => poolMax(), bad).toThrow(/DB_POOL_MAX/);
    }
  });
});
