import { describe, expect, it } from "vitest";
import type { DbOwner } from "../../scripts/lib/db";
import { rehearsalSweepDecision } from "../../scripts/lib/deploy/database";
import { HOST } from "../../scripts/lib/proc";

describe("rehearsal sweep decision", () => {
  const owner = (o: Partial<DbOwner> = {}): DbOwner => ({ owner: "hourglass-throwaway", pid: 4242, host: HOST, createdAt: "2026-12-05T00:00:00Z", ...o });
  const alive = (o: DbOwner) => o.pid === 4242;

  it("keeps a copy whose ownership lock is held", () => {
    expect(rehearsalSweepDecision({ lockFree: false, owner: null }, alive)).not.toBe("drop");
  });
  it("keeps a copy whose owner pid is alive", () => {
    expect(rehearsalSweepDecision({ lockFree: true, owner: owner() }, alive)).toMatch(/alive/);
  });
  it("keeps a copy owned by another host", () => {
    expect(rehearsalSweepDecision({ lockFree: true, owner: owner({ host: "elsewhere" }) }, alive)).toMatch(/another host/);
  });
  it("drops a copy whose owner is gone, or that has no owner record", () => {
    expect(rehearsalSweepDecision({ lockFree: true, owner: owner({ pid: 1 }) }, alive)).toBe("drop");
    expect(rehearsalSweepDecision({ lockFree: true, owner: null }, alive)).toBe("drop");
  });
});
