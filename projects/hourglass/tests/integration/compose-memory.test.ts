// Enforces class `prod-oom-unprotected` (CLK-68): compose protects app-prod from memory pressure and caps development
// and testing. db-prod's compose block stays as it was until CLK-101's cutover: a differing block would let a plain
// `docker compose up -d` recreate it with no backup. Reads `docker compose config`, never a running container.
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { composeConfig, desiredSettings, type MemSettings } from "../../scripts/lib/deploy/db-container";
import { PROJECT_ROOT } from "../../scripts/lib/env";

const GiB = 1024 ** 3;
const files = ["-f", join(PROJECT_ROOT, "infra", "docker-compose.yml"), "-f", join(PROJECT_ROOT, "infra", "docker-compose.app-dev.yml")];
const CAPPED = ["db-dev", "db-test", "app-dev", "app-test"] as const;
const DBS = ["db-dev", "db-test"] as const;

let s: Record<string, MemSettings>;
beforeAll(async () => {
  const config = await composeConfig(files);
  s = Object.fromEntries([...CAPPED, "app-prod", "db-prod"].map((name) => [name, desiredSettings(config, name)]));
});

describe("compose memory guards", () => {
  it("app-prod: oom_score_adj -500 and a reservation, never a hard limit", () => {
    expect(s["app-prod"]!.oomScoreAdj).toBe(-500);
    expect(s["app-prod"]!.memoryReservation).toBeGreaterThan(0);
    expect(s["app-prod"]!.memory).toBe(0);
  });

  it("db-prod: no memory settings and the default stop timeout (CLK-101 gives it its own at the cutover)", () => {
    expect(s["db-prod"]).toEqual({ memory: 0, memorySwap: 0, memoryReservation: 0, oomScoreAdj: 0, stopTimeoutS: null });
  });

  it.each(CAPPED)("%s: mem_limit with swap at twice the limit, no OOM protection", (name) => {
    expect(s[name]!.memory).toBeGreaterThan(0);
    expect(s[name]!.memorySwap).toBe(2 * s[name]!.memory);
    expect(s[name]!.oomScoreAdj).toBeGreaterThanOrEqual(0);
  });

  it.each(DBS)("%s: 60 s stop grace, so Postgres finishes its fast shutdown", (name) => {
    expect(s[name]!.stopTimeoutS).toBe(60);
  });

  it("fits a 7.75 GiB VM: dev/test caps ≤ 4.25 GiB, reservations ≤ 1.5 GiB", () => {
    expect(CAPPED.reduce((sum, n) => sum + s[n]!.memory, 0)).toBeLessThanOrEqual(4.25 * GiB);
    expect(s["app-prod"]!.memoryReservation).toBeLessThanOrEqual(1.5 * GiB);
  });
});
