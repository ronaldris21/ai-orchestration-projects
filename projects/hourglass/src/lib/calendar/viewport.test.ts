import { describe, expect, it } from "vitest";
import type { BlockEntry, DayBlock } from "./layout";
import { offScreen, openMinute } from "./viewport";

const block = (startMinute: number, endMinute: number, continuesFromPrevious = false) => ({ startMinute, endMinute, continuesFromPrevious }) as DayBlock<BlockEntry>;

describe("openMinute", () => {
  it("is the earlier of an hour before now and the first entry", () => {
    expect(openMinute([[block(600, 660)]], 900)).toBe(600);
    expect(openMinute([[block(600, 660)]], 300)).toBe(240);
    expect(openMinute([[]], 20)).toBe(0);
  });

  it("opens a past range at its first entry, or at 07:00 when it is empty", () => {
    expect(openMinute([[block(720, 780)], [block(540, 600)]], null)).toBe(540);
    expect(openMinute([[], []], null)).toBe(420);
  });

  it("ignores the rest of an entry that began the day before", () => {
    expect(openMinute([[block(0, 60, true), block(540, 600)]], null)).toBe(540);
  });
});

describe("offScreen", () => {
  const days = [[block(0, 60), block(540, 600)], [block(1200, 1260), block(1300, 1310)]];

  it("counts the blocks wholly above and below, and finds the nearest of each", () => {
    expect(offScreen(days, 500, 1000, 24)).toEqual({ above: 1, below: 2, nextAbove: { day: 0, minute: 0 }, nextBelow: { day: 1, minute: 1200 } });
  });

  it("counts a short block as visible while its drawn box is", () => {
    expect(offScreen([[block(480, 485)]], 500, 1000, 24).above).toBe(0);
  });
});
