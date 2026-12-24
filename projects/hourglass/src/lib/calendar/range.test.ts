import { describe, expect, it } from "vitest";
import { monthWeeks, moveDate, presets, rangeName, shiftMonth } from "./range";

// Wednesday.
const TODAY = "2026-03-11";

describe("rangeName", () => {
  it("names the preset the view shows", () => {
    expect(rangeName("day", TODAY, TODAY, 1)).toBe("Today");
    expect(rangeName("day", "2026-03-10", TODAY, 1)).toBe("Yesterday");
    expect(rangeName("week", "2026-03-15", TODAY, 1)).toBe("This week");
    expect(rangeName("week", "2026-03-02", TODAY, 1)).toBe("Last week");
  });

  it("otherwise formats the range", () => {
    expect(rangeName("week", "2026-02-25", TODAY, 1)).toBe("Feb 23 – Mar 1, 2026");
    expect(rangeName("day", "2026-03-09", TODAY, 1)).toBe("Mon, Mar 9, 2026");
  });
});

describe("presets", () => {
  it("offers Today and Yesterday as days, This week and Last week as weeks, leaving out the date that means now", () => {
    expect(presets(TODAY)).toEqual([
      { label: "Today", view: "day" },
      { label: "Yesterday", view: "day", date: "2026-03-10" },
      { label: "This week", view: "week" },
      { label: "Last week", view: "week", date: "2026-03-04" },
    ]);
  });
});

describe("monthWeeks", () => {
  it("lays a month out in weeks from the week start, with blanks outside the month", () => {
    const weeks = monthWeeks("2026-03", 1);
    expect(weeks[0]).toEqual([null, null, null, null, null, null, "2026-03-01"]);
    expect(weeks).toHaveLength(6);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(monthWeeks("2026-02", 0)).toHaveLength(4);
  });
});

describe("moving in the month grids", () => {
  it("moves by day, week, week edge and month", () => {
    expect(moveDate("2026-03-11", "ArrowLeft", 1)).toBe("2026-03-10");
    expect(moveDate("2026-03-11", "ArrowRight", 1)).toBe("2026-03-12");
    expect(moveDate("2026-03-11", "ArrowUp", 1)).toBe("2026-03-04");
    expect(moveDate("2026-03-11", "ArrowDown", 1)).toBe("2026-03-18");
    expect(moveDate("2026-03-11", "Home", 1)).toBe("2026-03-09");
    expect(moveDate("2026-03-11", "End", 1)).toBe("2026-03-15");
    expect(moveDate("2026-03-31", "PageUp", 1)).toBe("2026-02-28");
    expect(moveDate("2026-01-31", "PageDown", 1)).toBe("2026-02-28");
    expect(moveDate("2026-03-11", "a", 1)).toBeNull();
  });

  it("steps months across years", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });
});
