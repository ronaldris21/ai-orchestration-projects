import { describe, expect, it } from "vitest";
import { createFormatter } from "@/lib/format";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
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

  it.each([
    ["12h", ["12 AM", "9:15 AM", "12 PM", "12 AM"]],
    ["24h", ["00:00", "09:15", "12:00", "00:00"]],
  ] as const)("labels hours and the minutes between them on the user's %s clock", (timeFormat, labels) => {
    const fmt = createFormatter({ ...DEFAULT_PREFERENCES, timeZone: "UTC", timeFormat });
    expect([0, 555, 720, 1440].map((minute) => clockLabel(minute, fmt))).toEqual(labels);
  });
});
