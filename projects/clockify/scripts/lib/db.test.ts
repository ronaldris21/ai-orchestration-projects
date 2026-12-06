import { describe, expect, it } from "vitest";
import { type DbOwner, type SweepPolicy, parseOwner, sweepDecision } from "./db";
import { HOST } from "./proc";

const now = Date.parse("2026-12-05T22:00:00Z");
const hoursAgo = (h: number) => now - h * 3600_000;
const owner = (pid: number, host = HOST): DbOwner => ({ owner: "hourglass-throwaway", pid, host, createdAt: "x" });
const policy: SweepPolicy = { now, maxAgeMs: 2 * 3600_000, unownedMaxAgeMs: 24 * 3600_000, isOwnerAlive: (o) => o.pid === 111 };

describe("sweepDecision", () => {
  it("drops an old, idle database whose owner process is dead", () => {
    expect(sweepDecision({ name: `ci_${hoursAgo(3)}_abc123`, owner: owner(222), connections: 0 }, policy)).toBe("drop");
  });

  it("keeps an old database whose owner process is alive (a long-running preview)", () => {
    expect(sweepDecision({ name: `preview_${hoursAgo(9)}_abc123`, owner: owner(111), connections: 0 }, policy)).toMatch(/alive/);
  });

  it("keeps an old database with an open connection, whatever its owner", () => {
    expect(sweepDecision({ name: `preview_${hoursAgo(9)}_abc123`, owner: owner(222), connections: 1 }, policy)).toMatch(/in use/);
    expect(sweepDecision({ name: `ci_${hoursAgo(30)}_abc123`, owner: null, connections: 2 }, policy)).toMatch(/in use/);
  });

  it("keeps young databases and databases owned on another host", () => {
    expect(sweepDecision({ name: `ci_${hoursAgo(1)}_abc123`, owner: owner(222), connections: 0 }, policy)).toBe("young");
    expect(sweepDecision({ name: `ci_${hoursAgo(5)}_abc123`, owner: owner(222, "elsewhere"), connections: 0 }, policy)).toMatch(/another host/);
  });

  it("keeps a database with no owner record until the 24 h cutoff", () => {
    expect(sweepDecision({ name: `preview_${hoursAgo(3)}_abc123`, owner: null, connections: 0 }, policy)).toMatch(/no owner/);
    expect(sweepDecision({ name: `preview_${hoursAgo(25)}_abc123`, owner: null, connections: 0 }, policy)).toBe("drop");
  });

  it("never touches databases that are not throwaway ones", () => {
    for (const name of ["hourglass_test", "postgres", `ci_${hoursAgo(30)}`, `prod_${hoursAgo(30)}_abc123`, `ci_${hoursAgo(30)}_ABC123`]) {
      expect(sweepDecision({ name, owner: null, connections: 0 }, policy)).not.toBe("drop");
    }
  });
});

describe("parseOwner", () => {
  it("reads our owner record and ignores anything else", () => {
    expect(parseOwner(JSON.stringify(owner(5)))).toEqual(owner(5));
    expect(parseOwner(null)).toBeNull();
    expect(parseOwner("some other comment")).toBeNull();
    expect(parseOwner(JSON.stringify({ pid: 5, host: "h" }))).toBeNull();
  });
});
