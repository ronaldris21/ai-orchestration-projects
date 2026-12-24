import { describe, expect, it } from "vitest";
import { defaultRange, matchPreset, shiftRange, summaryPresets } from "./ranges";

const NOW = new Date("2026-12-09T15:00:00Z");
const ny = { now: NOW, timeZone: "America/New_York", weekStartsOn: 1 } as const;

describe("summaryPresets", () => {
  it("turns each CLK-6 preset into inclusive civil dates in the viewer's zone", () => {
    const byName = Object.fromEntries(summaryPresets(ny).map((p) => [p.name, [p.from, p.to]]));
    expect(byName).toEqual({
      today: ["2026-12-09", "2026-12-09"],
      yesterday: ["2026-12-08", "2026-12-08"],
      thisWeek: ["2026-12-07", "2026-12-13"],
      lastWeek: ["2026-11-30", "2026-12-06"],
      thisMonth: ["2026-12-01", "2026-12-31"],
      lastMonth: ["2026-11-01", "2026-11-30"],
      thisYear: ["2026-01-01", "2026-12-31"],
      last30Days: ["2026-11-10", "2026-12-09"],
    });
  });

  it("uses the viewer's today, not the server's", () => {
    const late = { ...ny, now: new Date("2026-12-10T03:00:00Z") };
    expect(summaryPresets(late).find((p) => p.name === "today")).toMatchObject({ from: "2026-12-09", to: "2026-12-09" });
  });
});

describe("defaultRange and matchPreset", () => {
  it("defaults to this week", () => {
    expect(defaultRange(ny)).toEqual({ from: "2026-12-07", to: "2026-12-13" });
  });

  it("names the preset a range equals, and nothing for a custom range", () => {
    expect(matchPreset({ from: "2026-12-07", to: "2026-12-13" }, ny)).toBe("thisWeek");
    expect(matchPreset({ from: "2026-12-07", to: "2026-12-12" }, ny)).toBeNull();
  });
});

describe("shiftRange", () => {
  it("moves a week by its seven days", () => {
    expect(shiftRange({ from: "2026-03-09", to: "2026-03-15" }, 1)).toEqual({ from: "2026-03-16", to: "2026-03-22" });
  });

  it("moves whole months by months, whatever their length", () => {
    expect(shiftRange({ from: "2026-03-01", to: "2026-03-31" }, -1)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(shiftRange({ from: "2026-01-01", to: "2026-12-31" }, -1)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  });

  it("stops at the supported years", () => {
    expect(shiftRange({ from: "2000-01-01", to: "2000-01-07" }, -1)).toBeNull();
  });
});
