import { describe, expect, it } from "vitest";
import { clockLabel, lineStep, parseSlot, pxPerMinute, stepSlot } from "./zoom";

describe("zoom", () => {
  it("reads a slot from the URL and falls back to an hour", () => {
    expect(parseSlot("5")).toBe(5);
    expect(parseSlot("120")).toBe(120);
    expect([parseSlot(null), parseSlot("7"), parseSlot("15.0"), parseSlot("")]).toEqual([60, 60, 60, 60]);
  });

  it("steps through 5 to 120 minutes and stops at the ends", () => {
    expect(stepSlot(60, -1)).toBe(30);
    expect(stepSlot(60, 1)).toBe(120);
    expect(stepSlot(5, -1)).toBe(5);
    expect(stepSlot(120, 1)).toBe(120);
  });

  it("draws one slot 60px tall", () => {
    expect([pxPerMinute(60), pxPerMinute(5), pxPerMinute(120)]).toEqual([1, 12, 0.5]);
    expect([lineStep(120), lineStep(60), lineStep(15), lineStep(5)]).toEqual([60, 30, 15, 5]);
  });

  it("labels hours and the minutes between them", () => {
    expect([clockLabel(0), clockLabel(555), clockLabel(720), clockLabel(1440)]).toEqual(["12 AM", "9:15 AM", "12 PM", "12 AM"]);
  });
});
