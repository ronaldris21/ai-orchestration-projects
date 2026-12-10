import { describe, expect, it } from "vitest";
import { type RollbackDeps, rollbackSteps } from "./pipeline";

const TARGET = "0123456789abcdef0123456789abcdef01234567";
const TREE = "/work/target-src";

function rig(fail?: "prepare" | "checkpoint" | "owned" | "swap" | "health" | "smoke") {
  const calls: string[] = [];
  const stepped: string[] = [];
  const at = (name: string, ...args: string[]) => {
    calls.push([name, ...args].join(" "));
    if (fail === name) throw new Error(`${name} failed`);
  };
  const deps: RollbackDeps = {
    prepareSmokeTree: async (sha) => (at("prepare", sha), TREE),
    checkpoint: async () => at("checkpoint"),
    assertPortOwned: async () => at("owned"),
    onSwap: () => void calls.push("onSwap"),
    swap: async (sha) => at("swap", sha),
    waitHealthy: async (sha) => at("health", sha),
    smoke: async (sha, root) => at("smoke", sha, root),
    step: (name) => void stepped.push(name),
  };
  return { deps, calls, stepped };
}

describe("rollbackSteps", () => {
  it("runs prepare(target) -> checkpoint -> port ownership -> onSwap -> swap(target) -> health(target) -> smoke(target, the prepared tree)", async () => {
    const { deps, calls, stepped } = rig();
    await rollbackSteps(TARGET, deps);
    expect(calls).toEqual([`prepare ${TARGET}`, "checkpoint", "owned", "onSwap", `swap ${TARGET}`, `health ${TARGET}`, `smoke ${TARGET} ${TREE}`]);
    expect(stepped).toEqual(["export", "swap", "smoke"]);
  });

  it("smokes from the target's tree, never from the running checkout", async () => {
    const { deps, calls } = rig();
    await rollbackSteps(TARGET, deps);
    expect(calls.at(-1)).toBe(`smoke ${TARGET} ${TREE}`);
  });

  it("when prepare throws: no checkpoint, no onSwap, no swap, and the step is export", async () => {
    const { deps, calls, stepped } = rig("prepare");
    await expect(rollbackSteps(TARGET, deps)).rejects.toThrow("prepare failed");
    expect(calls).toEqual([`prepare ${TARGET}`]);
    expect(stepped).toEqual(["export"]);
  });

  it("when checkpoint throws: no onSwap and no swap", async () => {
    const { deps, calls } = rig("checkpoint");
    await expect(rollbackSteps(TARGET, deps)).rejects.toThrow("checkpoint failed");
    expect(calls).toEqual([`prepare ${TARGET}`, "checkpoint"]);
  });

  it("when the port is held by something else: no onSwap and no swap, so a stop has nothing to swap back (CLK-181)", async () => {
    const { deps, calls, stepped } = rig("owned");
    await expect(rollbackSteps(TARGET, deps)).rejects.toThrow("owned failed");
    expect(calls).toEqual([`prepare ${TARGET}`, "checkpoint", "owned"]);
    expect(stepped.at(-1)).toBe("swap");
  });

  it("when the swap fails, onSwap has already been called so a stop can swap back, and the step is swap", async () => {
    const { deps, calls, stepped } = rig("swap");
    await expect(rollbackSteps(TARGET, deps)).rejects.toThrow("swap failed");
    expect(calls).toContain("onSwap");
    expect(stepped.at(-1)).toBe("swap");
  });

  it("when the smoke fails, the step is smoke", async () => {
    const { deps, stepped } = rig("smoke");
    await expect(rollbackSteps(TARGET, deps)).rejects.toThrow("smoke failed");
    expect(stepped.at(-1)).toBe("smoke");
  });
});
