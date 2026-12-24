import { describe, expect, it } from "vitest";
import { groupEntriesByWeekAndDay } from "../time/group";
import { dayTotals, layoutDay, offscreen, openingMinute, type BlockEntry, type DayBlock, type DayGroup, type LayoutOptions } from "./layout";

const NOW = new Date("2026-03-11T12:00:00Z");
const opts = (timeZone = "UTC", now = NOW) => ({ timeZone, now });
/** The entry blocks alone, for days where nothing is grouped. */
const blocksOf = (entries: BlockEntry[], date: string, options: LayoutOptions) => {
  const items = layoutDay(entries, date, options);
  expect(items.every((i) => i.kind === "entry")).toBe(true);
  return items as DayBlock<BlockEntry>[];
};
const groupsOf = (entries: BlockEntry[], date: string, options: LayoutOptions) => layoutDay(entries, date, options).filter((i): i is DayGroup<BlockEntry> => i.kind === "group");

let n = 0;
function entry(start: string, end: string | null): BlockEntry {
  const startedAt = new Date(start);
  const endedAt = end === null ? null : new Date(end);
  return {
    id: `e${++n}`,
    startedAt,
    endedAt,
    durationSeconds: endedAt === null ? null : Math.round((endedAt.getTime() - startedAt.getTime()) / 1000),
  };
}

const span = (b: { startMinute: number; endMinute: number }) => [b.startMinute, b.endMinute];

describe("layoutDay: position", () => {
  it("places an entry by its local start and end, in minutes since local midnight", () => {
    const [b] = blocksOf([entry("2026-03-11T09:00:00Z", "2026-03-11T10:30:00Z")], "2026-03-11", opts());
    expect(span(b!)).toEqual([540, 630]);
    expect(b).toMatchObject({ column: 0, columns: 1, running: false, continuesFromPrevious: false, continuesToNext: false, showsDuration: true });
  });

  it("uses the user's time zone, not the server's", () => {
    const e = entry("2026-01-14T14:00:00Z", "2026-01-14T15:00:00Z");
    expect(blocksOf([e], "2026-01-14", opts("America/New_York"))).toHaveLength(1);
    expect(span(blocksOf([e], "2026-01-14", opts("America/New_York"))[0]!)).toEqual([540, 600]);
    expect(span(blocksOf([e], "2026-01-14", opts("Asia/Tokyo"))[0]!)).toEqual([1380, 1440]);
  });

  it("leaves out entries that belong to other days", () => {
    const others = [entry("2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z"), entry("2026-03-12T09:00:00Z", "2026-03-12T10:00:00Z")];
    expect(blocksOf(others, "2026-03-11", opts())).toEqual([]);
  });
});

describe("layoutDay: overlapping entries sit side by side", () => {
  it("splits two overlapping entries into two columns, and leaves a later one alone", () => {
    const a = entry("2026-03-11T09:00:00Z", "2026-03-11T10:00:00Z");
    const b = entry("2026-03-11T09:30:00Z", "2026-03-11T10:30:00Z");
    const c = entry("2026-03-11T11:00:00Z", "2026-03-11T12:00:00Z");
    const blocks = blocksOf([c, b, a], "2026-03-11", opts());
    const by = (e: BlockEntry) => blocks.find((x) => x.entry === e)!;
    expect([by(a).column, by(a).columns]).toEqual([0, 2]);
    expect([by(b).column, by(b).columns]).toEqual([1, 2]);
    expect([by(c).column, by(c).columns]).toEqual([0, 1]);
  });

  it("lets entries that only touch share a column", () => {
    const a = entry("2026-03-11T09:00:00Z", "2026-03-11T10:00:00Z");
    const b = entry("2026-03-11T10:00:00Z", "2026-03-11T11:00:00Z");
    expect(blocksOf([a, b], "2026-03-11", opts()).map((x) => [x.column, x.columns])).toEqual([
      [0, 1],
      [0, 1],
    ]);
  });

  it("packs a long entry beside two short ones that follow each other", () => {
    const long = entry("2026-03-11T09:00:00Z", "2026-03-11T12:00:00Z");
    const s1 = entry("2026-03-11T09:00:00Z", "2026-03-11T10:00:00Z");
    const s2 = entry("2026-03-11T10:00:00Z", "2026-03-11T11:00:00Z");
    const blocks = blocksOf([long, s1, s2], "2026-03-11", opts());
    const by = (e: BlockEntry) => blocks.find((x) => x.entry === e)!;
    expect([by(long).column, by(s1).column, by(s2).column]).toEqual([0, 1, 1]);
    expect(blocks.every((b) => b.columns === 2)).toBe(true);
  });

  it("gives three entries that all overlap three columns", () => {
    const e = ["09:00", "09:15", "09:30"].map((t) => entry(`2026-03-11T${t}:00Z`, "2026-03-11T11:00:00Z"));
    expect(blocksOf(e, "2026-03-11", opts()).map((b) => [b.column, b.columns])).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
    ]);
  });

  it("gives no lanes to short entries that do not truly intersect: the next one keeps the full width below", () => {
    const a = entry("2026-03-11T09:00:00Z", "2026-03-11T09:05:00Z");
    const b = entry("2026-03-11T09:10:00Z", "2026-03-11T10:30:00Z");
    expect(blocksOf([a, b], "2026-03-11", opts()).map((x) => [x.column, x.columns, x.span, x.coveredMinutes])).toEqual([
      [0, 1, 1, 0],
      [0, 1, 1, 14],
    ]);
  });

  it("groups back-to-back short entries whose 24px boxes would hide each other, and separates them when zoomed in", () => {
    const run = [
      entry("2026-03-11T02:00:00Z", "2026-03-11T02:10:00Z"),
      entry("2026-03-11T02:10:00Z", "2026-03-11T02:15:00Z"),
      entry("2026-03-11T02:15:00Z", "2026-03-11T02:16:00Z"),
    ];
    const [group, ...rest] = groupsOf(run, "2026-03-11", opts());
    expect(rest).toEqual([]);
    expect(group).toMatchObject({ reason: "short", startMinute: 120, endMinute: 136, column: 0, columns: 1 });
    expect(group!.parts.map((p) => p.entry)).toEqual(run);
    expect(blocksOf(run, "2026-03-11", { ...opts(), minMinutes: 1 }).map((b) => b.columns)).toEqual([1, 1, 1]);
  });

  it("lets an entry take the free lanes beside it", () => {
    const early = [entry("2026-03-11T09:00:00Z", "2026-03-11T10:00:00Z"), entry("2026-03-11T09:00:00Z", "2026-03-11T09:10:00Z")];
    const after = entry("2026-03-11T09:20:00Z", "2026-03-11T11:00:00Z");
    const [long, short, next] = blocksOf([...early, after], "2026-03-11", { ...opts(), minMinutes: 1 });
    expect([long!.column, long!.span]).toEqual([0, 1]);
    expect([short!.column, short!.span]).toEqual([1, 1]);
    expect([next!.column, next!.columns]).toEqual([1, 2]);
  });

  it("folds the lanes beyond the limit into one chip that lists them", () => {
    const four = ["09:00", "09:15", "09:30", "09:45"].map((t) => entry(`2026-03-11T${t}:00Z`, "2026-03-11T11:00:00Z"));
    const items = layoutDay(four, "2026-03-11", { ...opts(), maxColumns: 3 });
    expect(items.map((i) => [i.kind, i.column, i.columns])).toEqual([
      ["entry", 0, 3],
      ["entry", 1, 3],
      ["group", 2, 3],
    ]);
    const chip = items[2] as DayGroup<BlockEntry>;
    expect(chip).toMatchObject({ reason: "lanes", startMinute: 570, endMinute: 660 });
    expect(chip.parts.map((p) => p.entry)).toEqual(four.slice(2));
  });
});

describe("layoutDay: entries across midnight", () => {
  const overnight = entry("2026-03-10T23:00:00Z", "2026-03-11T01:30:00Z");

  it("draws the part before midnight on the first day and the rest on the next", () => {
    const [first] = blocksOf([overnight], "2026-03-10", opts());
    const [second] = blocksOf([overnight], "2026-03-11", opts());
    expect(span(first!)).toEqual([1380, 1440]);
    expect(first).toMatchObject({ continuesToNext: true, continuesFromPrevious: false });
    expect(span(second!)).toEqual([0, 90]);
    expect(second).toMatchObject({ continuesToNext: false, continuesFromPrevious: true });
  });

  it("labels the duration on the first part only", () => {
    expect(blocksOf([overnight], "2026-03-10", opts())[0]!.showsDuration).toBe(true);
    expect(blocksOf([overnight], "2026-03-11", opts())[0]!.showsDuration).toBe(false);
  });

  it("draws every day of an entry that spans several", () => {
    const long = entry("2026-03-09T20:00:00Z", "2026-03-11T04:00:00Z");
    expect(blocksOf([long], "2026-03-10", opts()).map((b) => [...span(b), b.continuesFromPrevious, b.continuesToNext])).toEqual([[0, 1440, true, true]]);
  });

  it("follows the zone: 23:00 UTC is already tomorrow in Tokyo", () => {
    const e = entry("2026-03-10T14:30:00Z", "2026-03-10T16:00:00Z");
    expect(span(blocksOf([e], "2026-03-10", opts("Asia/Tokyo"))[0]!)).toEqual([1410, 1440]);
    expect(span(blocksOf([e], "2026-03-11", opts("Asia/Tokyo"))[0]!)).toEqual([0, 60]);
  });
});

describe("layoutDay: the running timer", () => {
  it("is drawn from its start up to now", () => {
    const running = entry("2026-03-11T09:00:00Z", null);
    const [b] = blocksOf([running], "2026-03-11", opts("UTC", new Date("2026-03-11T10:15:00Z")));
    expect(span(b!)).toEqual([540, 615]);
    expect(b!.running).toBe(true);
  });

  it("carries over midnight up to now", () => {
    const running = entry("2026-03-10T22:00:00Z", null);
    const now = new Date("2026-03-11T02:00:00Z");
    expect(span(blocksOf([running], "2026-03-11", opts("UTC", now))[0]!)).toEqual([0, 120]);
    expect(span(blocksOf([running], "2026-03-10", opts("UTC", now))[0]!)).toEqual([1320, 1440]);
  });

  it("does not appear on days after now", () => {
    const running = entry("2026-03-11T09:00:00Z", null);
    expect(blocksOf([running], "2026-03-12", opts("UTC", new Date("2026-03-11T10:00:00Z")))).toEqual([]);
  });
});

describe("layoutDay: daylight saving", () => {
  const ny = opts("America/New_York");

  it("on a 23-hour day (spring forward) places blocks by the wall clock", () => {
    const e = entry("2026-03-08T06:30:00Z", "2026-03-08T07:30:00Z");
    expect(span(blocksOf([e], "2026-03-08", ny)[0]!)).toEqual([90, 210]);
    expect(blocksOf([e], "2026-03-08", ny)[0]!.entry.durationSeconds).toBe(3600);
  });

  it("on a 23-hour day an entry that ends at the next midnight reaches the bottom of the grid", () => {
    const e = entry("2026-03-08T20:00:00Z", "2026-03-09T04:00:00Z");
    const [b] = blocksOf([e], "2026-03-08", ny);
    expect(span(b!)).toEqual([960, 1440]);
    expect(b).toMatchObject({ continuesToNext: false });
    expect(blocksOf([e], "2026-03-09", ny)).toEqual([]);
  });

  it("on a 25-hour day (fall back) an entry from the night before ends where the wall clock says", () => {
    const e = entry("2026-11-01T03:00:00Z", "2026-11-01T10:00:00Z");
    const [prev] = blocksOf([e], "2026-10-31", ny);
    const [day] = blocksOf([e], "2026-11-01", ny);
    expect(span(prev!)).toEqual([1380, 1440]);
    expect(span(day!)).toEqual([0, 300]);
  });

  it("on a 25-hour day an entry through the repeated hour never ends above its start", () => {
    const e = entry("2026-11-01T05:30:00Z", "2026-11-01T06:10:00Z");
    const [b] = blocksOf([e], "2026-11-01", ny);
    expect(b!.endMinute).toBeGreaterThanOrEqual(b!.startMinute);
    expect(b!.entry.durationSeconds).toBe(2400);
  });

  it("on a 25-hour day entries in the first and the second 1 AM hour sit side by side", () => {
    const first = entry("2026-11-01T05:15:00Z", "2026-11-01T05:45:00Z");
    const second = entry("2026-11-01T06:15:00Z", "2026-11-01T06:45:00Z");
    expect(blocksOf([first, second], "2026-11-01", ny).map((b) => b.columns)).toEqual([2, 2]);
  });
});

describe("dayTotals", () => {
  const timeZone = "America/New_York";
  const entries = [
    entry("2026-03-09T14:00:00Z", "2026-03-09T15:30:00Z"),
    entry("2026-03-09T20:00:00Z", "2026-03-09T20:20:05Z"),
    entry("2026-03-10T03:00:00Z", "2026-03-10T07:00:00Z"),
    entry("2026-03-10T15:00:00Z", "2026-03-10T16:00:00Z"),
    entry("2026-03-11T15:00:00Z", null),
  ];

  it("counts a whole entry on the day it started and leaves the running timer out", () => {
    const totals = dayTotals(entries, { timeZone, now: NOW });
    expect(totals.get("2026-03-09")).toBe(5400 + 1205 + 14400);
    expect(totals.get("2026-03-10")).toBe(3600);
    expect(totals.has("2026-03-11")).toBe(false);
  });

  it("matches the tracker's day totals for the same entries", () => {
    const finished = entries.filter((e) => e.endedAt !== null);
    const tracker = groupEntriesByWeekAndDay(finished, { timeZone, weekStartsOn: 1, now: NOW });
    const expected = new Map(tracker.flatMap((w) => w.days).map((d) => [d.date, d.totalSeconds]));
    expect(dayTotals(finished, { timeZone, now: NOW })).toEqual(expected);
  });
});

describe("openingMinute: the earlier of an hour before now and the first entry", () => {
  const day = (date: string, entries: BlockEntry[]) => ({ date, items: layoutDay(entries, date, opts()) });
  const late = entry("2026-03-11T20:00:00Z", "2026-03-11T21:00:00Z");

  it("is an hour before now when today is shown and the entries are later", () => {
    expect(openingMinute([day("2026-03-11", [late])], "2026-03-11", 720)).toBe(660);
  });

  it("is the first entry when that is earlier, or when today is not shown", () => {
    const early = entry("2026-03-11T05:30:00Z", "2026-03-11T06:00:00Z");
    expect(openingMinute([day("2026-03-11", [late, early])], "2026-03-11", 720)).toBe(330);
    expect(openingMinute([day("2026-03-11", [late])], "2026-04-01", 720)).toBe(1200);
  });

  it("does not count the rest of last night's entry as the first one, and falls back to 07:00", () => {
    const overnight = entry("2026-03-10T23:00:00Z", "2026-03-11T01:00:00Z");
    expect(openingMinute([day("2026-03-11", [overnight])], "2026-04-01", 720)).toBe(420);
  });
});

describe("offscreen", () => {
  it("counts the entries wholly above and below the window and names the nearest of each", () => {
    const es = [["01:00", "02:00"], ["03:00", "04:00"], ["09:00", "10:00"], ["20:00", "21:00"], ["22:00", "23:00"]].map(([a, b]) => entry(`2026-03-11T${a}:00Z`, `2026-03-11T${b}:00Z`));
    const items = layoutDay(es, "2026-03-11", opts());
    expect(offscreen(items, { from: 480, to: 900, minMinutes: 24 })).toEqual({ above: 2, aboveStart: 180, below: 2, belowStart: 1200 });
  });
});
