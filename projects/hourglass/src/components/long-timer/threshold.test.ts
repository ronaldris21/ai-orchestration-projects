import { describe, expect, it } from "vitest";
import { isLongTimer, LONG_TIMER_SECONDS, longTimerMinutes } from "./threshold";

const H = 3600;

describe("the long-running timer threshold", () => {
  it("is ten hours", () => {
    expect(LONG_TIMER_SECONDS).toBe(10 * H);
  });

  it.each([
    ["9:59:59", 10 * H - 1, false],
    ["10:00:00", 10 * H, true],
  ])("at %s: %s", (_, seconds, long) => {
    expect(isLongTimer(seconds)).toBe(long);
  });

  it("counts whole minutes once long, and nothing before", () => {
    expect(longTimerMinutes(10 * H - 1)).toBeNull();
    expect(longTimerMinutes(10 * H)).toBe(600);
    expect(longTimerMinutes(10 * H + 119)).toBe(601);
  });
});
