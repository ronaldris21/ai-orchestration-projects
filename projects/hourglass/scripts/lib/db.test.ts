import { describe, expect, it } from "vitest";
import { type DbOwner, type SweepPolicy, ownerAlive, parseOwner, sweepDecision } from "./db";
import { HOST, type Ident } from "./proc";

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

describe("parseOwner (the label)", () => {
  it("reads the record of another product's throwaway database, and nothing with another label", () => {
    expect(parseOwner(JSON.stringify({ ...owner(5), owner: "field-notes-throwaway" }))).toEqual({ ...owner(5), owner: "field-notes-throwaway" });
    for (const label of ["-throwaway", "hourglass", "hourglass-throwaway-2", "", 7, null]) expect(parseOwner(JSON.stringify({ ...owner(5), owner: label })), String(label)).toBeNull();
  });
});

describe("parseOwner (CLK-173 fields)", () => {
  it("keeps pidStart, worktree and branch, and drops any of them that is not a string", () => {
    const tagged = { ...owner(5), pidStart: "Thu Dec 10 00:33:38 2026", worktree: "/w", branch: "b" };
    expect(parseOwner(JSON.stringify(tagged))).toEqual(tagged);
    expect(parseOwner(JSON.stringify({ ...owner(5), pidStart: 7, worktree: ["/w"], branch: null }))).toEqual(owner(5));
  });
});

describe("ownerAlive", () => {
  const start = "Thu Dec 10 00:33:38 2026";
  const read = (s: string | null | "unknown") => (pid: number): Ident | null | "unknown" =>
    s === null || s === "unknown" ? s : { pid, start: s, command: "node" };

  it("is alive when the pid exists and its start time matches", () => {
    expect(ownerAlive({ ...owner(process.pid), pidStart: start }, read(start))).toBe(true);
  });
  it("is dead when the pid exists but started at another time (a reused pid)", () => {
    expect(ownerAlive({ ...owner(process.pid), pidStart: start }, read("Wed Dec  9 00:00:00 2026"))).toBe(false);
  });
  it("is alive when ps cannot say", () => {
    expect(ownerAlive({ ...owner(process.pid), pidStart: start }, read("unknown"))).toBe(true);
  });
  it("is alive when the pid exists but ps then reports no such process (a ps that cannot be trusted)", () => {
    expect(ownerAlive({ ...owner(process.pid), pidStart: start }, read(null))).toBe(true);
  });
  it("falls back to the pid check for a record with no start time", () => {
    expect(ownerAlive(owner(process.pid), read("Wed Dec  9 00:00:00 2026"))).toBe(true);
    expect(ownerAlive(owner(2 ** 22 + 12345))).toBe(false);
  });
});
