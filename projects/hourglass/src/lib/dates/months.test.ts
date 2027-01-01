import { describe, expect, it } from "vitest";
import { civilLabel, monthStart, monthWeeks } from "./months";

describe("civil months", () => {
  it("finds a month's first day, months away", () => {
    expect(monthStart("2026-01-31", -1)).toBe("2025-12-01");
    expect(monthStart("2026-12-05", 1)).toBe("2027-01-01");
    expect(monthStart("2026-03-11")).toBe("2026-03-01");
  });

  it("lays a month out in rows of seven from the week start, its neighbours' cells empty", () => {
    const weeks = monthWeeks("2026-03-01", 1);
    expect(weeks.map((w) => w.length)).toEqual([7, 7, 7, 7, 7, 7]);
    expect(weeks[0]).toEqual([null, null, null, null, null, null, "2026-03-01"]);
    expect(weeks[5]).toEqual(["2026-03-30", "2026-03-31", null, null, null, null, null]);
    expect(monthWeeks("2026-03-01", 0)[0]![0]).toBe("2026-03-01");
  });

  it("names a civil date whatever the machine's time zone", () => {
    expect(civilLabel("2026-03-01", "EEEE, MMMM d, yyyy")).toBe("Sunday, March 1, 2026");
  });
});
