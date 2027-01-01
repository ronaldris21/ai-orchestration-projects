import { describe, expect, it } from "vitest";
import { renewInMs } from "./session-renewal";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LIFETIMES = { expiresIn: (30 * DAY) / 1000, updateAge: DAY / 1000 };
const now = new Date("2026-03-09T12:00:00.000Z");
/** The end of a session last renewed `ms` ago. */
const renewed = (ms: number) => new Date(now.getTime() - ms + 30 * DAY);

describe("renewInMs", () => {
  it.each([
    ["just renewed", 0, DAY],
    ["renewed an hour ago", HOUR, 23 * HOUR],
    ["a millisecond before it is due", DAY - 1, 1],
    ["exactly one updateAge ago: due", DAY, 0],
    ["renewed long ago: due, never negative", 12 * DAY, 0],
  ])("%s", (_what, ago, expected) => {
    expect(renewInMs(renewed(ago), LIFETIMES, now)).toBe(expected);
  });
});
