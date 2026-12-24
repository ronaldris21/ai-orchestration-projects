import { describe, expect, it } from "vitest";
import { parseSlot, pxPerMinute, slotLabel, SLOTS, zoomedIn, zoomedOut } from "./zoom";

describe("zoom", () => {
  it("steps through 5, 10, 15, 30, 60 and 120 minutes and stops at the ends", () => {
    expect(SLOTS).toEqual([5, 10, 15, 30, 60, 120]);
    expect(zoomedIn(60)).toBe(30);
    expect(zoomedOut(60)).toBe(120);
    expect(zoomedIn(5)).toBeNull();
    expect(zoomedOut(120)).toBeNull();
  });

  it("draws a minute taller at every step in, one pixel per minute by default", () => {
    const heights = SLOTS.map(pxPerMinute);
    expect(heights).toEqual([...heights].sort((a, b) => b - a));
    expect(new Set(heights).size).toBe(SLOTS.length);
    expect(pxPerMinute(60)).toBe(1);
  });

  it("falls back to an hour for anything stored that is not a slot", () => {
    expect([parseSlot("15"), parseSlot("7"), parseSlot(null)]).toEqual([15, 60, 60]);
    expect([slotLabel(5), slotLabel(60), slotLabel(120)]).toEqual(["5 min", "1 h", "2 h"]);
  });
});
