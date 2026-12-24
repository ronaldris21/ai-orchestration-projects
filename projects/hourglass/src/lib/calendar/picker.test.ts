import { describe, expect, it } from "vitest";
import { activePreset, addMonths, fieldLabel, monthTitle, monthWeeks, moveDate, presets } from "./picker";

const TODAY = "2026-03-11"; // a Wednesday
const shown = (view: "week" | "day", date: string) => ({ view, date, today: TODAY, weekStartsOn: 1 as const });

describe("presets and the field label", () => {
  it("offers Today, Yesterday, This week and Last week", () => {
    expect(presets(TODAY).map((p) => [p.label, p.view, p.date])).toEqual([
      ["Today", "day", "2026-03-11"],
      ["Yesterday", "day", "2026-03-10"],
      ["This week", "week", "2026-03-11"],
      ["Last week", "week", "2026-03-04"],
    ]);
  });

  it("names a range that matches a preset, from any day in it", () => {
    expect(fieldLabel(shown("day", "2026-03-11"))).toBe("Today");
    expect(fieldLabel(shown("day", "2026-03-10"))).toBe("Yesterday");
    expect(fieldLabel(shown("week", "2026-03-15"))).toBe("This week");
    expect(fieldLabel(shown("week", "2026-03-02"))).toBe("Last week");
    expect(activePreset(shown("week", "2026-03-02"))?.label).toBe("Last week");
  });

  it("otherwise shows the formatted range or day", () => {
    expect(fieldLabel(shown("week", "2026-02-18"))).toBe("Feb 16 – 22, 2026");
    expect(fieldLabel(shown("day", "2026-03-01"))).toBe("Sun, Mar 1, 2026");
    expect(activePreset(shown("day", "2026-03-01"))).toBeUndefined();
  });
});

describe("month grid", () => {
  it("lays out whole weeks from the week start", () => {
    const weeks = monthWeeks("2026-03", 1);
    expect(weeks).toHaveLength(6);
    expect(weeks[0]![0]).toBe("2026-02-23");
    expect(weeks[5]![6]).toBe("2026-04-05");
    expect(monthWeeks("2026-03", 0)[0]![0]).toBe("2026-03-01");
    expect(monthTitle("2026-03")).toBe("March 2026");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });

  it("moves the focused day with the arrow, Home, End and Page keys", () => {
    const move = (key: string, from = TODAY) => moveDate(from, key, 1);
    expect([move("ArrowLeft"), move("ArrowRight"), move("ArrowUp"), move("ArrowDown")]).toEqual(["2026-03-10", "2026-03-12", "2026-03-04", "2026-03-18"]);
    expect([move("Home"), move("End")]).toEqual(["2026-03-09", "2026-03-15"]);
    expect([move("PageUp", "2026-03-31"), move("PageDown", "2026-03-31")]).toEqual(["2026-02-28", "2026-04-30"]);
    expect(move("a")).toBeNull();
  });
});
