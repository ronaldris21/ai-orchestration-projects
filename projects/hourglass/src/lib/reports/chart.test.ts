import { describe, expect, it } from "vitest";
import { createFormatter, DEFAULT_PREFERENCES, type Preferences } from "@/lib/format";
import { startOfLocalDay } from "@/lib/time";
import { axisTicks, bucketLabel, chartBuckets, donutSlices, foldOther, sliceColors } from "./chart";

const HOUR = 3_600_000;
const hours = (tz: string, from: string, to: string) => (startOfLocalDay(to, tz).getTime() - startOfLocalDay(from, tz).getTime()) / HOUR;

const fmt = (dateFormat: Preferences["dateFormat"] = "MM/DD/YYYY") => createFormatter({ ...DEFAULT_PREFERENCES, dateFormat, timeZone: "UTC" });

describe("chartBuckets", () => {
  it("makes one bucket per civil day, inclusive of both ends", () => {
    const { unit, buckets } = chartBuckets("2026-03-09", "2026-03-15", 1);
    expect(unit).toBe("day");
    expect(buckets.map((b) => b.from)).toEqual(["2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14", "2026-03-15"]);
    expect(buckets.every((b) => b.from === b.to)).toBe(true);
  });

  it.each([
    ["spring forward", "2026-03-07", "2026-03-09", [24, 23]],
    ["fall back", "2026-10-31", "2026-11-02", [24, 25]],
  ])("keeps one bucket per day over a DST change (%s), whose boundaries are 23 or 25 hours apart", (_name, from, to, lengths) => {
    const { buckets } = chartBuckets(from, to, 1);
    expect(buckets).toHaveLength(3);
    expect([hours("America/New_York", buckets[0]!.from, buckets[1]!.from), hours("America/New_York", buckets[1]!.from, buckets[2]!.from)]).toEqual(lengths);
  });

  it("stays daily at 31 days and switches to weeks at 32", () => {
    const month = chartBuckets("2026-03-01", "2026-03-31", 1);
    expect([month.unit, month.buckets.length]).toEqual(["day", 31]);
    expect(chartBuckets("2026-03-01", "2026-04-01", 1).unit).toBe("week");
  });

  it("cuts weekly buckets at the week start and clips the first and last to the range", () => {
    // 2026-03-04 is a Wednesday, 2026-04-07 a Tuesday.
    expect(chartBuckets("2026-03-04", "2026-04-07", 1).buckets).toEqual([
      { from: "2026-03-04", to: "2026-03-08" },
      { from: "2026-03-09", to: "2026-03-15" },
      { from: "2026-03-16", to: "2026-03-22" },
      { from: "2026-03-23", to: "2026-03-29" },
      { from: "2026-03-30", to: "2026-04-05" },
      { from: "2026-04-06", to: "2026-04-07" },
    ]);
    expect(chartBuckets("2026-03-04", "2026-04-07", 0).buckets[0]).toEqual({ from: "2026-03-04", to: "2026-03-07" });
  });
});

describe("bucketLabel", () => {
  it("names a day with its weekday, and a week with its first and last day", () => {
    expect(bucketLabel({ from: "2026-03-09", to: "2026-03-09" }, fmt())).toBe("Mon, Mar 9");
    expect(bucketLabel({ from: "2026-03-30", to: "2026-04-05" }, fmt())).toBe("Mar 30 – Apr 5");
  });

  it("follows the user's date format", () => {
    expect(bucketLabel({ from: "2026-03-09", to: "2026-03-09" }, fmt("DD/MM/YYYY"))).toBe("Mon, 9 Mar");
    expect(bucketLabel({ from: "2026-03-30", to: "2026-04-05" }, fmt("YYYY-MM-DD"))).toBe("2026-03-30 – 2026-04-05");
  });
});

describe("axisTicks", () => {
  it.each([
    [0, [0, 3600]],
    [1500, [0, 900, 1800]],
    [3 * 3600, [0, 3600, 7200, 10800]],
    [9 * 3600, [0, 4 * 3600, 8 * 3600, 12 * 3600]],
    [41 * 3600, [0, 20 * 3600, 40 * 3600, 60 * 3600]],
  ])("covers a tallest bar of %i seconds with at most four round steps", (max, ticks) => {
    expect(axisTicks(max)).toEqual(ticks);
  });

  it("always reaches the tallest bar, however large", () => {
    const ticks = axisTicks(12_345 * 3600);
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(12_345 * 3600);
    expect(ticks.length).toBeLessThanOrEqual(5);
  });
});

describe("donutSlices", () => {
  it("shares the ring out in proportion, each slice starting where the one before ends", () => {
    expect(donutSlices([3, 1])).toEqual([
      { offset: 0, share: 75 },
      { offset: 75, share: 25 },
    ]);
  });

  it("closes the ring even when the slices add up to more than the report's total (tags)", () => {
    expect(donutSlices([100, 100, 100, 100]).reduce((n, s) => n + s.share, 0)).toBeCloseTo(100);
    expect(donutSlices([])).toEqual([]);
    expect(donutSlices([0])).toEqual([{ offset: 0, share: 0 }]);
  });
});

describe("sliceColors", () => {
  it("gives a slice without a name the quiet colour, wherever it sorts, and never that colour to a named group", () => {
    for (const keys of [[null, "a", "b"], ["a", null, "b"], ["a", "b", "c", "d", "e", null]]) {
      const colors = sliceColors(keys);
      colors.forEach((color, i) => expect(color === "var(--muted-foreground)").toBe(keys[i] === null));
    }
  });

  it("separates the named slices by hue, and never repeats a colour among eight of them", () => {
    const colors = sliceColors(["a", "b", "c", "d", "e", "f", "g", "h"]);
    expect(new Set(colors).size).toBe(8);
    expect(colors.slice(0, 5).every((c) => c.startsWith("var(--chart-"))).toBe(true);
  });
});

describe("foldOther", () => {
  const groups = (...seconds: number[]) => seconds.map((s, i) => ({ id: i, seconds: s }));

  it("leaves eight groups or fewer alone", () => {
    const eight = groups(1, 2, 3, 4, 5, 6, 7, 8);
    expect(foldOther(eight)).toEqual({ shown: eight, rest: [] });
  });

  it("folds all but the eight largest, keeping the report's order", () => {
    const { shown, rest } = foldOther(groups(1, 90, 80, 70, 2, 60, 50, 40, 30, 20));
    expect(shown.map((g) => g.seconds)).toEqual([90, 80, 70, 60, 50, 40, 30, 20]);
    expect(rest.map((g) => g.seconds)).toEqual([1, 2]);
  });
});

describe("month buckets", () => {
  it("switches to months past half a year, clipping the ends to the range", () => {
    expect(chartBuckets("2026-01-01", "2026-07-02", 1).unit).toBe("week");
    const { unit, buckets } = chartBuckets("2025-12-15", "2026-11-29", 1);
    expect(unit).toBe("month");
    expect(buckets).toHaveLength(12);
    expect(buckets[0]).toEqual({ from: "2025-12-15", to: "2025-12-31" });
    expect(buckets[2]).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(buckets.at(-1)).toEqual({ from: "2026-11-01", to: "2026-11-29" });
    expect(bucketLabel(buckets[2]!, fmt(), unit)).toBe("Feb 2026");
  });
});
