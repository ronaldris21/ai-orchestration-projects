import { describe, expect, it } from "vitest";
import { arrangeDay, type DayPart } from "./layout";
import { DEFAULT_SLOT, MIN_BLOCK_PX, parseSlot, pxPerMinute, SLOT_MINUTES, slotLabel, stepSlot, type Slot } from "./zoom";

describe("zoom steps", () => {
  it("steps through 5, 10, 15, 30, 60 and 120 minutes and stops at the ends", () => {
    expect(SLOT_MINUTES).toEqual([5, 10, 15, 30, 60, 120]);
    expect(DEFAULT_SLOT).toBe(60);
    expect(SLOT_MINUTES.map((s) => stepSlot(s, "in"))).toEqual([5, 5, 10, 15, 30, 60]);
    expect(SLOT_MINUTES.map((s) => stepSlot(s, "out"))).toEqual([10, 15, 30, 60, 120, 120]);
  });

  it("makes every minute taller with each step in", () => {
    const scales = SLOT_MINUTES.map(pxPerMinute);
    expect([...scales].sort((a, b) => b - a)).toEqual(scales);
    expect(new Set(scales).size).toBe(scales.length);
    expect(pxPerMinute(60)).toBe(1);
  });

  it("reads a stored slot and falls back to the default for anything else", () => {
    expect(parseSlot("15")).toBe(15);
    for (const raw of [null, "", "7", "abc", "15.0"]) expect(parseSlot(raw)).toBe(60);
  });

  it("names a slot in words", () => {
    expect(SLOT_MINUTES.map(slotLabel)).toEqual(["5 minutes", "10 minutes", "15 minutes", "30 minutes", "1 hour", "2 hours"]);
  });
});

// CLK-242 brief 1: top and height are exact to the minute at every zoom; only the minimum height differs.
describe("block geometry at every zoom", () => {
  const part = (startMinute: number, endMinute: number): DayPart<{ id: string; startedAt: Date; endedAt: Date; durationSeconds: number }> => ({
    entry: { id: `${startMinute}`, startedAt: new Date(0), endedAt: new Date(0), durationSeconds: 0 },
    date: "2026-03-11",
    startMinute,
    endMinute,
    running: false,
    continuesFromPrevious: false,
    continuesToNext: false,
    showsDuration: true,
  });

  it.each(SLOT_MINUTES)("at %i minutes keeps the real start and end", (slot: Slot) => {
    const items = arrangeDay([part(547, 562), part(600, 840)], { minMinutes: MIN_BLOCK_PX / pxPerMinute(slot) });
    expect(items.map((i) => [i.startMinute, i.endMinute])).toEqual([
      [547, 562],
      [600, 840],
    ]);
  });
});
