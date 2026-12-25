import { describe, expect, it } from "vitest";
import { openMinute, outOfSight } from "./viewport";

const block = (startMinute: number, continuesFromPrevious = false) => ({ startMinute, continuesFromPrevious });

describe("openMinute", () => {
  it("opens on the earlier of now minus an hour and the first entry", () => {
    expect(openMinute([block(600), block(540)], 14 * 60)).toBe(540);
    expect(openMinute([block(600)], 8 * 60)).toBe(420);
    expect(openMinute([], 30)).toBe(0);
  });

  it("opens on the first entry of a range without today, else at 07:00", () => {
    expect(openMinute([block(900)], null)).toBe(900);
    expect(openMinute([], null)).toBe(420);
  });

  it("does not open at midnight for the tail of the night before", () => {
    expect(openMinute([block(0, true), block(600)], null)).toBe(600);
  });
});

describe("outOfSight", () => {
  it("splits what is wholly above or below the window, nearest first", () => {
    const spans = [{ top: 0, bottom: 50 }, { top: 60, bottom: 100 }, { top: 90, bottom: 130 }, { top: 700, bottom: 720 }, { top: 500, bottom: 520 }];
    const { above, below } = outOfSight(spans, 100, 400);
    expect(above.map((s) => s.top)).toEqual([60, 0]);
    expect(below.map((s) => s.top)).toEqual([500, 700]);
  });
});
