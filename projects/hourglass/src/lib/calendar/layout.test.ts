import { describe, expect, it } from "vitest";
import { groupEntriesByWeekAndDay } from "../time/group";
import { arrange, dayTotals, layoutDay, CHIP_PX, MIN_BLOCK_PX, MIN_LANE_PX, type BlockEntry } from "./layout";

const NOW = new Date("2026-03-11T12:00:00Z");
const opts = (timeZone = "UTC", now = NOW) => ({ timeZone, now });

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
    const [b] = layoutDay([entry("2026-03-11T09:00:00Z", "2026-03-11T10:30:00Z")], "2026-03-11", opts());
    expect(span(b!)).toEqual([540, 630]);
    expect(b).toMatchObject({ column: 0, columns: 1, running: false, continuesFromPrevious: false, continuesToNext: false, showsDuration: true });
  });

  it("uses the user's time zone, not the server's", () => {
    const e = entry("2026-01-14T14:00:00Z", "2026-01-14T15:00:00Z");
    expect(layoutDay([e], "2026-01-14", opts("America/New_York"))).toHaveLength(1);
    expect(span(layoutDay([e], "2026-01-14", opts("America/New_York"))[0]!)).toEqual([540, 600]);
    expect(span(layoutDay([e], "2026-01-14", opts("Asia/Tokyo"))[0]!)).toEqual([1380, 1440]);
  });

  it("leaves out entries that belong to other days", () => {
    const others = [entry("2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z"), entry("2026-03-12T09:00:00Z", "2026-03-12T10:00:00Z")];
    expect(layoutDay(others, "2026-03-11", opts())).toEqual([]);
  });
});

describe("layoutDay: overlapping entries sit side by side", () => {
  it("splits two overlapping entries into two columns, and leaves a later one alone", () => {
    const a = entry("2026-03-11T09:00:00Z", "2026-03-11T10:00:00Z");
    const b = entry("2026-03-11T09:30:00Z", "2026-03-11T10:30:00Z");
    const c = entry("2026-03-11T11:00:00Z", "2026-03-11T12:00:00Z");
    const blocks = layoutDay([c, b, a], "2026-03-11", opts());
    const by = (e: BlockEntry) => blocks.find((x) => x.entry === e)!;
    expect([by(a).column, by(a).columns]).toEqual([0, 2]);
    expect([by(b).column, by(b).columns]).toEqual([1, 2]);
    expect([by(c).column, by(c).columns]).toEqual([0, 1]);
  });

  it("lets entries that only touch share a column", () => {
    const a = entry("2026-03-11T09:00:00Z", "2026-03-11T10:00:00Z");
    const b = entry("2026-03-11T10:00:00Z", "2026-03-11T11:00:00Z");
    expect(layoutDay([a, b], "2026-03-11", opts()).map((x) => [x.column, x.columns])).toEqual([
      [0, 1],
      [0, 1],
    ]);
  });

  it("packs a long entry beside two short ones that follow each other", () => {
    const long = entry("2026-03-11T09:00:00Z", "2026-03-11T12:00:00Z");
    const s1 = entry("2026-03-11T09:00:00Z", "2026-03-11T10:00:00Z");
    const s2 = entry("2026-03-11T10:00:00Z", "2026-03-11T11:00:00Z");
    const blocks = layoutDay([long, s1, s2], "2026-03-11", opts());
    const by = (e: BlockEntry) => blocks.find((x) => x.entry === e)!;
    expect([by(long).column, by(s1).column, by(s2).column]).toEqual([0, 1, 1]);
    expect(blocks.every((b) => b.columns === 2)).toBe(true);
  });

  it("gives three entries that all overlap three columns", () => {
    const e = ["09:00", "09:15", "09:30"].map((t) => entry(`2026-03-11T${t}:00Z`, "2026-03-11T11:00:00Z"));
    expect(layoutDay(e, "2026-03-11", opts()).map((b) => [b.column, b.columns])).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
    ]);
  });

  // CLK-242 brief 1: "Overlap lanes apply only to entries whose intervals truly intersect".
  it("gives a short entry no lane of its own when the next one does not intersect it", () => {
    const a = entry("2026-03-11T09:00:00Z", "2026-03-11T09:05:00Z");
    const b = entry("2026-03-11T09:10:00Z", "2026-03-11T09:40:00Z");
    expect(layoutDay([a, b], "2026-03-11", opts()).map((x) => x.columns)).toEqual([1, 1]);
    expect(layoutDay([entry("2026-03-11T09:00:00Z", "2026-03-11T09:00:00Z")], "2026-03-11", opts())).toHaveLength(1);
  });
});

/** Entries of 2026-03-11 given as "HH:mm-HH:mm", arranged at one minute per pixel unless said otherwise. */
function arranged(times: string[], options: { minMinutes?: number; width?: number } = {}) {
  const list = times.map((t) => {
    const [from, to] = t.split("-");
    return entry(`2026-03-11T${from}:00Z`, `2026-03-11T${to}:00Z`);
  });
  const { minMinutes = MIN_BLOCK_PX, width = 6 * MIN_LANE_PX } = options;
  return arrange(layoutDay(list, "2026-03-11", opts()), { minMinutes, width });
}

const shape = (items: ReturnType<typeof arranged>) => items.map((i) => [i.kind, i.startMinute, i.endMinute, i.column, i.columns, i.insetMinutes]);

describe("arrange: what is drawn", () => {
  it("keeps every entry at its own times", () => {
    expect(shape(arranged(["09:00-10:00", "10:00-10:10", "11:00-12:00"]))).toEqual([
      ["entry", 540, 600, 0, 1, 0],
      ["entry", 600, 610, 0, 1, 0],
      ["entry", 660, 720, 0, 1, 0],
    ]);
  });

  it("starts a long entry's text below the short one that reaches into it, without moving its box", () => {
    expect(shape(arranged(["02:00-02:10", "02:10-03:00"]))).toEqual([
      ["entry", 120, 130, 0, 1, 0],
      ["entry", 130, 180, 0, 1, 14],
    ]);
  });

  it("gathers back-to-back entries too short to draw apart into one stack, not into lanes", () => {
    const items = arranged(["02:00-02:10", "02:10-02:15", "02:15-02:16"]);
    expect(shape(items)).toEqual([["stack", 120, 136, 0, 1, 0]]);
    expect(items[0]).toMatchObject({ reason: "short" });
    expect(items[0]!.kind === "stack" && items[0]!.blocks).toHaveLength(3);
  });

  it("draws them apart again when zoomed in", () => {
    expect(arranged(["02:00-02:10", "02:10-02:15", "02:15-02:20"], { minMinutes: 2 }).map((i) => i.kind)).toEqual(["entry", "entry", "entry"]);
  });

  it("turns the lanes a column cannot hold into a +N chip beside the ones that fit", () => {
    const items = arranged(["09:00-10:00", "09:05-10:05", "09:10-10:10", "09:15-10:30"], { width: 3 * MIN_LANE_PX });
    expect(shape(items)).toEqual([
      ["entry", 540, 600, 0, 2, 0],
      ["entry", 545, 605, 1, 2, 0],
      ["stack", 550, 630, 2, 2, 0],
    ]);
    expect(items.map((i) => i.reservedPx)).toEqual([CHIP_PX, CHIP_PX, CHIP_PX]);
    expect(items[2]!.kind === "stack" && items[2]!.blocks).toHaveLength(2);
  });

  it("keeps one real entry in a phone's column of three overlapping ones", () => {
    const items = arranged(["09:00-11:00", "09:30-10:30", "10:00-11:30"], { width: 95 });
    expect(items.map((i) => i.kind)).toEqual(["entry", "stack"]);
    expect(items[1]!.kind === "stack" && items[1]!.blocks).toHaveLength(2);
  });

  it("shows only the stack when not even one lane fits beside the chip", () => {
    expect(shape(arranged(["09:00-10:00", "09:30-10:30"], { width: MIN_LANE_PX }))).toEqual([["stack", 540, 630, 0, 1, 0]]);
  });

  it("leaves a cluster of four in four lanes when the column is wide enough", () => {
    expect(arranged(["09:00-10:00", "09:05-10:05", "09:10-10:10", "09:15-10:15"]).map((i) => i.columns)).toEqual([4, 4, 4, 4]);
  });
});

describe("layoutDay: entries across midnight", () => {
  const overnight = entry("2026-03-10T23:00:00Z", "2026-03-11T01:30:00Z");

  it("draws the part before midnight on the first day and the rest on the next", () => {
    const [first] = layoutDay([overnight], "2026-03-10", opts());
    const [second] = layoutDay([overnight], "2026-03-11", opts());
    expect(span(first!)).toEqual([1380, 1440]);
    expect(first).toMatchObject({ continuesToNext: true, continuesFromPrevious: false });
    expect(span(second!)).toEqual([0, 90]);
    expect(second).toMatchObject({ continuesToNext: false, continuesFromPrevious: true });
  });

  it("labels the duration on the first part only", () => {
    expect(layoutDay([overnight], "2026-03-10", opts())[0]!.showsDuration).toBe(true);
    expect(layoutDay([overnight], "2026-03-11", opts())[0]!.showsDuration).toBe(false);
  });

  it("draws every day of an entry that spans several", () => {
    const long = entry("2026-03-09T20:00:00Z", "2026-03-11T04:00:00Z");
    expect(layoutDay([long], "2026-03-10", opts()).map((b) => [...span(b), b.continuesFromPrevious, b.continuesToNext])).toEqual([[0, 1440, true, true]]);
  });

  it("follows the zone: 23:00 UTC is already tomorrow in Tokyo", () => {
    const e = entry("2026-03-10T14:30:00Z", "2026-03-10T16:00:00Z");
    expect(span(layoutDay([e], "2026-03-10", opts("Asia/Tokyo"))[0]!)).toEqual([1410, 1440]);
    expect(span(layoutDay([e], "2026-03-11", opts("Asia/Tokyo"))[0]!)).toEqual([0, 60]);
  });
});

describe("layoutDay: the running timer", () => {
  it("is drawn from its start up to now", () => {
    const running = entry("2026-03-11T09:00:00Z", null);
    const [b] = layoutDay([running], "2026-03-11", opts("UTC", new Date("2026-03-11T10:15:00Z")));
    expect(span(b!)).toEqual([540, 615]);
    expect(b!.running).toBe(true);
  });

  it("carries over midnight up to now", () => {
    const running = entry("2026-03-10T22:00:00Z", null);
    const now = new Date("2026-03-11T02:00:00Z");
    expect(span(layoutDay([running], "2026-03-11", opts("UTC", now))[0]!)).toEqual([0, 120]);
    expect(span(layoutDay([running], "2026-03-10", opts("UTC", now))[0]!)).toEqual([1320, 1440]);
  });

  it("does not appear on days after now", () => {
    const running = entry("2026-03-11T09:00:00Z", null);
    expect(layoutDay([running], "2026-03-12", opts("UTC", new Date("2026-03-11T10:00:00Z")))).toEqual([]);
  });
});

describe("layoutDay: daylight saving", () => {
  const ny = opts("America/New_York");

  it("on a 23-hour day (spring forward) places blocks by the wall clock", () => {
    const e = entry("2026-03-08T06:30:00Z", "2026-03-08T07:30:00Z");
    expect(span(layoutDay([e], "2026-03-08", ny)[0]!)).toEqual([90, 210]);
    expect(layoutDay([e], "2026-03-08", ny)[0]!.entry.durationSeconds).toBe(3600);
  });

  it("on a 23-hour day an entry that ends at the next midnight reaches the bottom of the grid", () => {
    const e = entry("2026-03-08T20:00:00Z", "2026-03-09T04:00:00Z");
    const [b] = layoutDay([e], "2026-03-08", ny);
    expect(span(b!)).toEqual([960, 1440]);
    expect(b).toMatchObject({ continuesToNext: false });
    expect(layoutDay([e], "2026-03-09", ny)).toEqual([]);
  });

  it("on a 25-hour day (fall back) an entry from the night before ends where the wall clock says", () => {
    const e = entry("2026-11-01T03:00:00Z", "2026-11-01T10:00:00Z");
    const [prev] = layoutDay([e], "2026-10-31", ny);
    const [day] = layoutDay([e], "2026-11-01", ny);
    expect(span(prev!)).toEqual([1380, 1440]);
    expect(span(day!)).toEqual([0, 300]);
  });

  it("on a 25-hour day an entry through the repeated hour never ends above its start", () => {
    const e = entry("2026-11-01T05:30:00Z", "2026-11-01T06:10:00Z");
    const [b] = layoutDay([e], "2026-11-01", ny);
    expect(b!.endMinute).toBeGreaterThanOrEqual(b!.startMinute);
    expect(b!.entry.durationSeconds).toBe(2400);
  });

  it("on a 25-hour day entries in the first and the second 1 AM hour sit side by side", () => {
    const first = entry("2026-11-01T05:15:00Z", "2026-11-01T05:45:00Z");
    const second = entry("2026-11-01T06:15:00Z", "2026-11-01T06:45:00Z");
    expect(layoutDay([first, second], "2026-11-01", ny).map((b) => b.columns)).toEqual([2, 2]);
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
