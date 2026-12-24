import { describe, expect, it } from "vitest";
import { addMonth, fieldLabel, monthWeeks, moveDate, presetFor, presetTarget } from "./picker";

// Thursday 2026-03-12, weeks from Monday.
const now = { today: "2026-03-12", weekStartsOn: 1 as const };

describe("date picker presets", () => {
  it("sends Today and Yesterday to the day view, the weeks to the week view", () => {
    expect(presetTarget("today", now)).toEqual({ view: "day" });
    expect(presetTarget("yesterday", now)).toEqual({ view: "day", date: "2026-03-11" });
    expect(presetTarget("thisWeek", now)).toEqual({ view: "week" });
    expect(presetTarget("lastWeek", now)).toEqual({ view: "week", date: "2026-03-05" });
  });

  it("names the range it shows, and writes out any other", () => {
    expect(presetFor("week", "2026-03-15", now)).toBe("thisWeek");
    expect(presetFor("week", "2026-03-02", now)).toBe("lastWeek");
    expect(presetFor("day", "2026-03-11", now)).toBe("yesterday");
    expect(fieldLabel("day", "2026-03-12", now)).toBe("Today");
    expect(fieldLabel("week", "2026-02-18", now)).toBe("Feb 16 – 22, 2026");
    expect(fieldLabel("day", "2026-02-18", now)).toBe("Wed, Feb 18, 2026");
  });
});

describe("date picker months", () => {
  it("lays a month out in weeks and leaves the neighbours' days out", () => {
    const weeks = monthWeeks("2026-03", 1);
    expect(weeks).toHaveLength(6);
    expect(weeks[0]).toEqual([null, null, null, null, null, null, "2026-03-01"]);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
  });

  it("steps months across years", () => {
    expect([addMonth("2026-01", -1), addMonth("2026-12", 1)]).toEqual(["2025-12", "2027-01"]);
  });

  it("moves focus with the arrow, Home, End and Page keys", () => {
    const move = (key: string) => moveDate("2026-03-12", key, 1);
    expect(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].map(move)).toEqual(["2026-03-11", "2026-03-13", "2026-03-05", "2026-03-19", "2026-03-09", "2026-03-15"]);
    expect([move("PageUp"), move("PageDown"), move("Tab")]).toEqual(["2026-02-12", "2026-04-12", null]);
    expect(moveDate("2026-03-31", "PageUp", 1)).toBe("2026-02-28");
  });
});
