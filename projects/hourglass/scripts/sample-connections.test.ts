import { describe, expect, it } from "vitest";
import { descendants, flagValue, summarize } from "./sample-connections";

describe("descendants", () => {
  it("follows ppid links from the root and ignores unrelated processes", () => {
    const ps = " 10 1\n 11 10\n 12 11\n 20 1\n 21 20\n";
    expect([...descendants(10, ps)].sort()).toEqual([10, 11, 12]);
  });
});

describe("summarize", () => {
  it("splits connections into own (owner pid in the tree), foreign (another owner) and the rest", () => {
    const rows = [
      { datname: "ci_1_a", owner_pid: "11", n: 7 },
      { datname: "ci_2_b", owner_pid: "99", n: 30 },
      { datname: "hourglass_test", owner_pid: null, n: 12 },
    ];
    expect(summarize(rows, new Set([10, 11]))).toEqual({ total: 49, own: 7, foreign: 30 });
  });
});

describe("flagValue", () => {
  it("reads the value after the flag and is undefined for a flag that is absent", () => {
    expect(flagValue(["--hz", "10"], "--hz")).toBe("10");
    expect(flagValue(["--hz", "10"], "--out")).toBeUndefined();
  });
});
