// Enforces class `prod-oom-unprotected` (CLK-68): compose keeps production protected from memory pressure and caps
// development and testing. Reads `docker compose config` (compose's own parser), never a running container.
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { composeConfig, desiredSettings, type MemSettings } from "../../scripts/lib/deploy/db-container";
import { PROJECT_ROOT } from "../../scripts/lib/env";

const GiB = 1024 ** 3;
const files = ["-f", join(PROJECT_ROOT, "infra", "docker-compose.yml"), "-f", join(PROJECT_ROOT, "infra", "docker-compose.app-dev.yml")];
const CAPPED = ["db-dev", "db-test", "app-dev", "app-test"] as const;
const PROD = { "db-prod": -900, "app-prod": -500 } as const;
const DBS = ["db-dev", "db-test", "db-prod"] as const;

let s: Record<string, MemSettings>;
beforeAll(async () => {
  const config = await composeConfig(files);
  s = Object.fromEntries([...CAPPED, ...Object.keys(PROD), ...DBS].map((name) => [name, desiredSettings(config, name)]));
});

describe("compose memory guards", () => {
  it.each(Object.entries(PROD))("%s: oom_score_adj %d and a reservation, never a hard limit", (name, adj) => {
    expect(s[name]!.oomScoreAdj).toBe(adj);
    expect(s[name]!.memoryReservation).toBeGreaterThan(0);
    expect(s[name]!.memory).toBe(0);
  });

  it.each(CAPPED)("%s: mem_limit with swap at twice the limit, no OOM protection", (name) => {
    expect(s[name]!.memory).toBeGreaterThan(0);
    expect(s[name]!.memorySwap).toBe(2 * s[name]!.memory);
    expect(s[name]!.oomScoreAdj).toBeGreaterThanOrEqual(0);
  });

  it.each(DBS)("%s: 60 s stop grace, so Postgres finishes its fast shutdown", (name) => {
    expect(s[name]!.stopTimeoutS).toBe(60);
  });

  it("fits a 7.75 GiB VM: dev/test caps ≤ 4.25 GiB, production reservations ≤ 1.5 GiB", () => {
    expect(CAPPED.reduce((sum, n) => sum + s[n]!.memory, 0)).toBeLessThanOrEqual(4.25 * GiB);
    expect(s["db-prod"]!.memoryReservation + s["app-prod"]!.memoryReservation).toBeLessThanOrEqual(1.5 * GiB);
  });
});
