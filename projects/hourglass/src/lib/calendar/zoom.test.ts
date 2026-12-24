import { describe, expect, it } from "vitest";
import { DEFAULT_SLOT, parseSlot, PX_PER_MINUTE, SLOT_MINUTES, slotLabel, stepSlot } from "./zoom";

describe("zoom", () => {
  it("steps through 5, 10, 15, 30, 60 and 120 minutes, stopping at both ends", () => {
    expect([...SLOT_MINUTES]).toEqual([5, 10, 15, 30, 60, 120]);
    expect(DEFAULT_SLOT).toBe(60);
    expect(stepSlot(60, "in")).toBe(30);
    expect(stepSlot(60, "out")).toBe(120);
    expect(stepSlot(5, "in")).toBe(5);
    expect(stepSlot(120, "out")).toBe(120);
  });

  it("draws a minute taller at every step in", () => {
    const heights = SLOT_MINUTES.map((s) => PX_PER_MINUTE[s]);
    expect(heights).toEqual([...heights].sort((a, b) => b - a));
    expect(new Set(heights).size).toBe(heights.length);
  });

  it("reads a slot from the URL or storage and refuses anything else", () => {
    expect(parseSlot("15")).toBe(15);
    for (const bad of ["7", "", "1e1", null, undefined, ["5", "10"]]) expect(parseSlot(bad)).toBeNull();
  });

  it("names a slot size", () => {
    expect([5, 30, 60, 120].map((s) => slotLabel(s as 5))).toEqual(["5 min", "30 min", "1 h", "2 h"]);
  });
});
