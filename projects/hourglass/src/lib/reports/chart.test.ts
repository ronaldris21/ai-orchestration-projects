import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createFormatter, DEFAULT_PREFERENCES, type Preferences } from "@/lib/format";
import { startOfLocalDay } from "@/lib/time";
import { axisTicks, axisYears, barAt, bucketLabel, chartBuckets, donutSlices, foldGroups, OTHER_SLICE, OUTSIDE_GAP, otherRow, QUIET_SLICE, sliceColors, sliceMarks, spansYears } from "./chart";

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

  it("switches to months past a quarter, clipping the first and last to the range", () => {
    expect(chartBuckets("2026-03-01", "2026-05-31", 1).unit).toBe("week");
    const year = chartBuckets("2025-12-15", "2026-12-14", 1);
    expect([year.unit, year.buckets.length]).toEqual(["month", 13]);
    expect(year.buckets.slice(0, 2)).toEqual([
      { from: "2025-12-15", to: "2025-12-31" },
      { from: "2026-01-01", to: "2026-01-31" },
    ]);
    expect(year.buckets.at(-1)).toEqual({ from: "2026-12-01", to: "2026-12-14" });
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
    expect(bucketLabel({ from: "2026-03-09", to: "2026-03-09" }, fmt(), false)).toBe("Mon, Mar 9");
    expect(bucketLabel({ from: "2026-03-30", to: "2026-04-05" }, fmt(), false)).toBe("Mar 30 – Apr 5");
  });

  it("names a whole month by its name and year", () => {
    expect(bucketLabel({ from: "2026-02-01", to: "2026-02-28" }, fmt(), false)).toBe("February 2026");
  });

  it("follows the user's date format", () => {
    expect(bucketLabel({ from: "2026-03-09", to: "2026-03-09" }, fmt("DD/MM/YYYY"), false)).toBe("Mon, 9 Mar");
    expect(bucketLabel({ from: "2026-03-30", to: "2026-04-05" }, fmt("YYYY-MM-DD"), false)).toBe("2026-03-30 – 2026-04-05");
  });

  it("carries the year in every label of a range over two years (B05)", () => {
    const { unit, buckets } = chartBuckets("2025-09-15", "2026-01-10", 1);
    expect(unit).toBe("month");
    expect(spansYears(buckets)).toBe(true);
    expect(buckets.map((b) => bucketLabel(b, fmt(), true))).toEqual(["Sep 15, 2025 – Sep 30, 2025", "October 2025", "November 2025", "December 2025", "Jan 1, 2026 – Jan 10, 2026"]);
    expect(bucketLabel({ from: "2026-01-01", to: "2026-01-01" }, fmt(), true)).toBe("Thu, Jan 1, 2026");
  });

  it("knows a range within one year", () => {
    expect(spansYears(chartBuckets("2026-01-01", "2026-12-31", 1).buckets)).toBe(false);
    expect(spansYears([])).toBe(false);
  });
});

describe("barAt", () => {
  it("gives the column under a point, and the end one past either end", () => {
    expect([0, 9.9, 10, 55, 119.9].map((x) => barAt(x, 120, 12))).toEqual([0, 0, 1, 5, 11]);
    expect([barAt(-4, 120, 12), barAt(120, 120, 12), barAt(400, 120, 12)]).toEqual([0, 11, 11]);
  });
});

describe("axisYears", () => {
  const { buckets } = chartBuckets("2025-09-01", "2026-03-31", 1);

  it("writes the year under the first label shown and under the first of a new year", () => {
    expect([...axisYears(buckets, [0, 1, 2, 3, 4, 5, 6])]).toEqual([
      [0, "2025"],
      [4, "2026"],
    ]);
    // With labels thinned out, the year goes under the next one that is there.
    expect([...axisYears(buckets, [0, 3, 6])]).toEqual([
      [0, "2025"],
      [6, "2026"],
    ]);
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

describe("foldGroups", () => {
  const groups = (n: number) => Array.from({ length: n }, (_, i) => ({ seconds: i + 1 }));

  it("draws up to eight groups as they come", () => {
    expect(foldGroups(groups(8))).toEqual({ shown: groups(8), rest: [] });
  });

  it("keeps the eight biggest of more and folds the others", () => {
    const { shown, rest } = foldGroups(groups(11));
    expect(shown.map((g) => g.seconds)).toEqual([11, 10, 9, 8, 7, 6, 5, 4]);
    expect(rest.map((g) => g.seconds)).toEqual([3, 2, 1]);
  });
});

describe("otherRow", () => {
  const rest = [{ seconds: 200 }, { seconds: 100 }];

  it("adds up groups that don't overlap, and says how many there are", () => {
    expect(otherRow(rest, "project")).toEqual({ name: "Other (2 projects)", seconds: 300, labeled: true });
    expect(otherRow(rest.slice(1), "client")).toEqual({ name: "Other (1 client)", seconds: 100, labeled: true });
  });

  it("is sized by its tags' sum but not labeled with it, since tags overlap (B04)", () => {
    expect(otherRow(rest, "tag")).toEqual({ name: "Other (2 tags)", seconds: 300, labeled: false });
  });
});

describe("sliceColors", () => {
  it("gives eight groups eight colours", () => {
    expect(new Set(sliceColors(Array.from({ length: 8 }, (_, i) => `k${i}`))).size).toBe(8);
  });

  it("keeps a slice without a group quiet, and never gives its colour to a group", () => {
    const colors = sliceColors(["a", null, "b", "c"]);
    expect(colors[1]).toBe(QUIET_SLICE);
    expect(colors.filter((c) => c === QUIET_SLICE)).toHaveLength(1);
  });
});

/** A ring whose slices have these colours and shares (in percent). */
const ring = (colors: string[], shares: number[]) => sliceMarks(colors.map((color, i) => ({ color, share: shares[i]! })));
const sizes = [2, 3, 4, 5, 6, 7, 8, 9];
/** Every pair of positions in a ring of `count`. */
const pairs = (count: number) => Array.from({ length: count }, (_, a) => Array.from({ length: count - a - 1 }, (_, i) => [a, a + i + 1] as const)).flat();

describe("sliceMarks", () => {
  it("numbers a slice under 6% outside the ring and never hatches it, and from 6% numbers it at its middle", () => {
    const marks = ring(["red", "red", "blue"], [5.9, 6, 88.1]);
    expect(marks.map((m) => m.label)).toEqual(["outside", "inside", "inside"]);
    expect(marks[0]!.hatched).toBe(false);
    expect(marks[1]!.angle).toBeCloseTo((5.9 + 3) * 3.6);
    expect(marks[2]!.angle).toBeCloseTo((11.9 + 44.05) * 3.6);
  });

  it.each([
    ["alone", [30, 2, 68]],
    ["in a row", [90, 1, 1, 1, 1, 1, 1, 4]],
    ["on both sides of twelve o'clock", [1, 1, 1, 94, 1, 1, 1]],
    ["all but one", [92, 1, 1, 1, 1, 1, 1, 1, 1]],
  ])("keeps the numbers outside the ring apart: thin slices %s", (_name, shares) => {
    const angles = ring(shares.map((_, i) => `c${i}`), shares)
      .filter((m) => m.label === "outside")
      .map((m) => m.angle);
    for (const [a, b] of pairs(angles.length)) {
      const apart = Math.abs(angles[a]! - angles[b]!);
      expect(Math.min(apart, 360 - apart), `${angles[a]} and ${angles[b]}`).toBeGreaterThanOrEqual(OUTSIDE_GAP - 1e-9);
    }
  });
});

// The test design D dropped: "never gives two touching slices of a ring the same shade". It holds as it was for the
// colours the app picks. A project keeps its own colour, which another may share, so there the fill tells them apart.
describe("no two slices that could be taken for one another", () => {
  const touching = (colors: string[]) => colors.map((color, i) => [color, colors[(i + 1) % colors.length]!] as const);

  it.each([1, 2, 3, 4, 5, 6, 7, 8])("gives no two touching slices one colour: %i picked colours, then \"Other\"", (count) => {
    for (const unnamed of [-1, 0, 1, count - 1]) {
      const colors = [...sliceColors(Array.from({ length: count }, (_, i) => (i === unnamed ? null : `k${i}`))), OTHER_SLICE];
      for (const [a, b] of touching(colors)) expect(a).not.toBe(b);
    }
  });

  it.each(sizes)("fills two projects of one colour differently wherever they sit in a ring of %i, unless both are thin", (count) => {
    for (const [a, b] of pairs(count)) {
      for (const thin of [[], [a], [b]]) {
        const colors = Array.from({ length: count }, (_, i) => (i === a || i === b ? "shared" : `c${i}`));
        const marks = ring(colors, colors.map((_, i) => (thin.includes(i) ? 2 : 20)));
        expect(marks[a]!.hatched, `slices ${a} and ${b}, thin ${thin.join()}`).not.toBe(marks[b]!.hatched);
      }
    }
  });

  it("takes turns along a run of one colour", () => {
    expect(ring(["a", "a", "a", "a", "b"], [20, 20, 20, 20, 20]).map((m) => m.hatched)).toEqual([false, true, false, true, false]);
  });

  it.each([
    ["two of them thin", ["k", "k", "k", "e"], [81, 9, 5, 5]],
    ["two of them across twelve o'clock", ["a", "b", "a", "a"], [25, 25, 25, 25]],
  ])("tells touching slices apart with three projects of one colour, %s", (_name, colors, shares) => {
    const hatched = ring(colors, shares).map((m) => m.hatched);
    colors.forEach((color, i) => {
      const next = (i + 1) % colors.length;
      if (color === colors[next] && (shares[i]! >= 6 || shares[next]! >= 6)) expect(hatched[i], `slices ${i} and ${next}`).not.toBe(hatched[next]);
    });
  });

  it("leaves no touching slices alike when some pattern tells them all apart (random rings)", () => {
    let seed = 395;
    const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
    let solvable = 0;
    for (let run = 0; run < 2000; run++) {
      const colors = Array.from({ length: 2 + random(8) }, () => "abc"[random(3)]!);
      const shares = colors.map(() => (random(3) === 0 ? 2 : 20));
      const hatchesThin = (hatched: boolean[]) => hatched.some((is, i) => is && shares[i]! < 6);
      const alike = (hatched: boolean[]) => touching(colors).some(([a, b], i) => a === b && hatched[i] === hatched[(i + 1) % colors.length]);
      const patterns = Array.from({ length: 2 ** colors.length }, (_, n) => colors.map((_, i) => Boolean(n & (1 << i))));
      const marks = ring(colors, shares).map((m) => m.hatched);
      expect(hatchesThin(marks)).toBe(false);
      if (!patterns.some((pattern) => !hatchesThin(pattern) && !alike(pattern))) continue;
      solvable++;
      expect(alike(marks), `${colors.join()} at ${shares.join()}`).toBe(false);
    }
    expect(solvable).toBeGreaterThan(500);
  });

  it("tells two thin slices of one colour apart by their numbers alone", () => {
    const [first, second] = ring(["shared", "shared", "other"], [2, 2, 96]);
    expect([first!.hatched, second!.hatched]).toEqual([false, false]);
    expect(Math.abs(second!.angle - first!.angle)).toBeGreaterThanOrEqual(OUTSIDE_GAP - 1e-9);
  });
});

/** OKLab: what `color-mix(in oklab, …)` mixes in, and what the theme's `oklch` tokens are a polar form of. */
type Lab = [number, number, number];

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

function themeToken(selector: ":root" | ".dark") {
  const block = new RegExp(`${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`).exec(css)![1]!;
  return (name: string): Lab => {
    const [, l, c, h] = new RegExp(`--${name}:\\s*oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`).exec(block)!;
    const hue = (Number(h) * Math.PI) / 180;
    return [Number(l), Number(c) * Math.cos(hue), Number(c) * Math.sin(hue)];
  };
}

/** A slice's CSS colour, `var(--x)` or a mix of two of them, as it is painted. */
function painted(color: string, token: (name: string) => Lab): Lab {
  const single = /^var\(--([\w-]+)\)$/.exec(color);
  if (single) return token(single[1]!);
  const [, first, percent, second] = /^color-mix\(in oklab, var\(--([\w-]+)\) (\d+)%, var\(--([\w-]+)\)\)$/.exec(color)!;
  const share = Number(percent) / 100;
  const other = token(second!);
  return token(first!).map((v, i) => v * share + other[i]! * (1 - share)) as Lab;
}

function luminance([L, a, b]: Lab): number {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (x: number) => Math.min(1, Math.max(0, x));
  return (
    0.2126 * clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) +
    0.7152 * clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) +
    0.0722 * clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  );
}

// The ring is a graphic on a card: WCAG asks 3:1 of each slice. The project's own colours are the palette's business.
describe.each([
  ["light", ":root"],
  ["dark", ".dark"],
] as const)("the slice colours the app picks, in the %s theme", (_name, selector) => {
  const token = themeToken(selector);
  const picked = [...sliceColors(["a", "b", "c", "d", "e", "f", "g", "h", null]), OTHER_SLICE];

  it.each(picked)("%s is at least 3:1 on the card", (color) => {
    const [light, dark] = [luminance(painted(color, token)), luminance(token("card"))].sort((x, y) => y - x);
    expect((light! + 0.05) / (dark! + 0.05)).toBeGreaterThanOrEqual(3);
  });
});
