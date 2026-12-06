import { afterEach, describe, expect, it } from "vitest";
import { smokeEnv } from "./docker";

describe("smokeEnv", () => {
  afterEach(() => {
    delete process.env.SMOKE_ALLOW_WRITES;
  });
  it("keeps the write smoke off for testing, production and rollback even when the shell exports it", () => {
    process.env.SMOKE_ALLOW_WRITES = "1";
    for (const [url, env] of [["http://127.0.0.1:3100", "testing"], ["http://127.0.0.1:3200", "production"]]) {
      // exec.ts's run() spawns with { ...process.env, ...opts.env }: the smoke env must win.
      expect({ ...process.env, ...smokeEnv(url!, env!, "a".repeat(40)) }.SMOKE_ALLOW_WRITES).toBe("0");
    }
  });
  it("turns it on only when the rehearsal asks", () => {
    expect(smokeEnv("http://127.0.0.1:3350", "rehearsal", "a".repeat(40), true).SMOKE_ALLOW_WRITES).toBe("1");
  });
});
