import { describe, expect, it } from "vitest";
import { groupEntriesByWeekAndDay } from "../time/group";
import { arrange, dayTotals, layoutDay, CHIP_PX, GROUP_UNDER_MINUTES, MIN_BLOCK_PX, MIN_LANE_PX, type BlockEntry, type DayBlock, type Placed } from "./layout";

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
    expect(b).toMatchObject({ running: false, continuesFromPrevious: false, continuesToNext: false, showsDuration: true });
  });

  it("uses the user's time zone, not the server's", () => {
    const e = entry("2026-01-14T14:00:00Z", "2026-01-14T15:00:00Z");
    expect(layoutDay([e], "2026-01-14", opts("America/New_York"))).toHaveLength(1);
    expect(span(layoutDay([e], "2026-01-14", opts("America/New_York"))[0]!)).toEqual([540, 600]);
    expect(span(layoutDay([e], "2026-01-14", opts("Asia/Tokyo"))[0]!)).toEqual([1380, 1440]);
  });

  it("keeps an entry of no length, also one exactly at midnight, on that day only", () => {
    const at = (time: string) => entry(time, time);
    expect(layoutDay([at("2026-03-11T09:00:00Z")], "2026-03-11", opts())).toHaveLength(1);
    const midnight = at("2026-03-11T00:00:00Z");
    expect(["2026-03-10", "2026-03-11", "2026-03-12"].map((d) => layoutDay([midnight], d, opts()).length)).toEqual([0, 1, 0]);
  });

  it("leaves out entries that belong to other days", () => {
    const others = [entry("2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z"), entry("2026-03-12T09:00:00Z", "2026-03-12T10:00:00Z")];
    expect(layoutDay(others, "2026-03-11", opts())).toEqual([]);
  });
});

/** A phone's day column in Week view, a 1440 px window's, and Day view's on a phone. */
const PHONE = 95;
const DESKTOP = 160;
const WIDE = 600;

const DAY = "2026-03-11";
/** Entries of one day given as "HH:mm-HH:mm", in minutes. */
const dayOf = (times: string[]) => {
  const list = times.map((t) => {
    const [from, to] = t.split("-");
    return entry(`${DAY}T${from}:00Z`, `${DAY}T${to}:00Z`);
  });
  return layoutDay(list, DAY, opts());
};

type Zoom = { minMinutes?: number; width?: number };
type Item = Placed<BlockEntry>;

/** Arranged at one minute per pixel (the default zoom) in a wide column, unless said otherwise. */
const arranged = (times: string[], { minMinutes = MIN_BLOCK_PX, width = WIDE }: Zoom = {}) => arrange(dayOf(times), { minMinutes, width });

const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(Math.round(minute % 60)).padStart(2, "0")}`;
const range = (b: { startMinute: number; endMinute: number }) => `${clock(b.startMinute)}-${clock(b.endMinute)}`;
const listed = (item: Item): DayBlock<BlockEntry>[] => (item.kind === "entry" ? [item.block] : item.blocks);

/** "09:00-10:00 @0/2" for an entry in the first of two lanes, "[a b] short @0/1" for a stack, "[a b] +N" for a chip. */
const drawn = (items: Item[]) =>
  items.map((i) => {
    if (i.kind === "entry") return `${range(i)} @${i.column}/${i.columns}`;
    const names = `[${i.blocks.map(range).join(" ")}]`;
    return i.reason === "lanes" ? `${names} +${i.blocks.length}` : `${names} short @${i.column}/${i.columns}`;
  });
const insets = (items: Item[]) => items.map((i) => i.insetMinutes);

describe("arrange: entries that overlap get lanes side by side", () => {
  it("splits two overlapping entries into two lanes, and leaves a later one alone", () => {
    expect(drawn(arranged(["11:00-12:00", "09:30-10:30", "09:00-10:00"]))).toEqual(["09:00-10:00 @0/2", "09:30-10:30 @1/2", "11:00-12:00 @0/1"]);
  });

  it("lets entries that only touch share a lane", () => {
    expect(drawn(arranged(["09:00-10:00", "10:00-11:00"]))).toEqual(["09:00-10:00 @0/1", "10:00-11:00 @0/1"]);
  });

  it("packs a long entry beside two that follow each other", () => {
    expect(drawn(arranged(["09:00-12:00", "09:00-10:00", "10:00-11:00"]))).toEqual(["09:00-12:00 @0/2", "09:00-10:00 @1/2", "10:00-11:00 @1/2"]);
  });

  it("gives three entries that all overlap three lanes", () => {
    expect(drawn(arranged(["09:00-11:00", "09:15-11:00", "09:30-11:00"]))).toEqual(["09:00-11:00 @0/3", "09:15-11:00 @1/3", "09:30-11:00 @2/3"]);
  });

  // CLK-242 brief 1: "Overlap lanes apply only to entries whose intervals truly intersect".
  it("gives a short entry no lane of its own when the next one has room under it", () => {
    expect(drawn(arranged(["09:00-09:05", "09:10-10:00"]))).toEqual(["09:00-09:05 @0/1", "09:10-10:00 @0/1"]);
  });
});

describe("arrange, rule 1: only entries under 15 minutes are gathered for their height", () => {
  it("keeps every entry at its own times", () => {
    expect(arranged(["09:00-10:00", "10:00-10:10", "11:00-12:00"]).map(span)).toEqual([
      [540, 600],
      [600, 610],
      [660, 720],
    ]);
  });

  it("gathers three five-minute entries in a row into one stack, not into lanes", () => {
    const items = arranged(["09:00-09:05", "09:05-09:10", "09:10-09:15"]);
    expect(drawn(items)).toEqual(["[09:00-09:05 09:05-09:10 09:10-09:15] short @0/1"]);
    expect(span(items[0]!)).toEqual([540, 555]);
  });

  it("leaves a lone short entry as an entry, and two whose drawn boxes don't meet", () => {
    expect(drawn(arranged(["09:00-09:05"]))).toEqual(["09:00-09:05 @0/1"]);
    expect(drawn(arranged(["09:00-09:05", "09:24-09:29"]))).toEqual(["09:00-09:05 @0/1", "09:24-09:29 @0/1"]);
  });

  it("never gathers an entry of 15 minutes, however tight", () => {
    expect(GROUP_UNDER_MINUTES).toBe(15);
    expect(drawn(arranged(["09:00-09:14", "09:14-09:29"]))).toEqual(["09:00-09:14 @1/2", "09:14-09:29 @0/2"]);
    expect(drawn(arranged(["09:00-09:20", "09:20-09:40", "09:40-10:00"]))).toEqual(["09:00-09:20 @0/2", "09:20-09:40 @1/2", "09:40-10:00 @0/2"]);
    expect(drawn(arranged(["09:00-09:15", "09:15-09:30"], { minMinutes: 48 }))).toEqual(["09:00-09:15 @0/2", "09:15-09:30 @1/2"]);
  });

  it("gathers the short ones beside a long entry, which keeps its lane", () => {
    expect(drawn(arranged(["09:00-12:00", "09:00-09:05", "09:05-09:10", "09:10-09:15"], { width: PHONE }))).toEqual(["09:00-12:00 @0/2", "[09:00-09:05 09:05-09:10 09:10-09:15] short @1/2"]);
  });

  it("draws them apart again when zoomed in", () => {
    expect(drawn(arranged(["02:00-02:10", "02:10-02:15", "02:15-02:20"], { minMinutes: 2 }))).toEqual(["02:00-02:10 @0/1", "02:10-02:15 @0/1", "02:15-02:20 @0/1"]);
  });

  it("goes by the whole entry, not by the few minutes of it on this day", () => {
    const late = entry("2026-03-11T23:50:00Z", "2026-03-12T01:00:00Z");
    const before = entry("2026-03-11T23:40:00Z", "2026-03-11T23:50:00Z");
    const items = arrange(layoutDay([before, late], DAY, opts()), { minMinutes: 24, width: WIDE });
    expect(items.map((i) => i.kind)).toEqual(["entry", "entry"]);
    const runningSince = entry("2026-03-10T22:00:00Z", null);
    const today = layoutDay([runningSince, entry("2026-03-11T00:05:00Z", "2026-03-11T00:10:00Z")], DAY, opts("UTC", new Date("2026-03-11T00:05:00Z")));
    expect(arrange(today, { minMinutes: 24, width: WIDE }).map((i) => i.kind)).toEqual(["entry", "entry"]);
  });

  it("goes by real minutes on a 25-hour day: an hour from 1:30 to the second 1:30 is not short", () => {
    const hour = entry("2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z");
    const next = entry("2026-11-01T06:30:00Z", "2026-11-01T06:35:00Z");
    const items = arrange(layoutDay([hour, next], "2026-11-01", opts("America/New_York")), { minMinutes: 24, width: WIDE });
    expect(items.map((i) => i.kind)).toEqual(["entry", "entry"]);
  });
});

describe("arrange, rule 2: a box drawn taller than its time", () => {
  it("shares the lane with a longer entry that has room to start its text lower", () => {
    const items = arranged(["09:00-09:05", "09:05-12:00"]);
    expect(drawn(items)).toEqual(["09:00-09:05 @0/1", "09:05-12:00 @0/1"]);
    expect(insets(items)).toEqual([0, 19]);
  });

  it("sits beside one that has not: five minutes, then half an hour from 09:10", () => {
    const items = arranged(["09:00-09:05", "09:10-09:40"], { width: PHONE });
    expect(drawn(items)).toEqual(["09:00-09:05 @1/2", "09:10-09:40 @0/2"]);
    expect(insets(items)).toEqual([0, 0]);
  });

  it("needs a whole line of room, no less", () => {
    expect(drawn(arranged(["09:00-09:05", "09:10-09:48"]))).toEqual(["09:00-09:05 @0/1", "09:10-09:48 @0/1"]);
    expect(drawn(arranged(["09:00-09:05", "09:10-09:47"]))).toEqual(["09:00-09:05 @1/2", "09:10-09:47 @0/2"]);
  });

  it("is not moved by the rounding of seconds", () => {
    // 08:08:10 plus 24 minutes comes out a hair over 08:32:10.
    const list = [entry("2026-03-11T08:08:10Z", "2026-03-11T08:28:00Z"), entry("2026-03-11T08:32:10Z", "2026-03-11T08:52:00Z")];
    const items = arrange(layoutDay(list, DAY, opts()), { minMinutes: 24, width: WIDE });
    expect(items.map((i) => [i.columns, i.insetMinutes])).toEqual([
      [1, 0],
      [1, 0],
    ]);
  });
});

describe("arrange: a lane kept to a drawn end is free again at that second", () => {
  it("draws two lanes, not three, when the third entry starts right there", () => {
    // The first is drawn to 08:32:10, which comes out a hair later than the third one's start.
    const list = [["08:08:10", "08:28:00"], ["08:28:00", "08:50:00"], ["08:32:10", "08:58:00"]].map(([from, to]) => entry(`${DAY}T${from}Z`, `${DAY}T${to}Z`));
    const items = arrange(layoutDay(list, DAY, opts()), { minMinutes: 24, width: WIDE });
    expect(items.map((i) => i.columns)).toEqual([2, 2, 2]);
  });
});

describe("arrange, rule 3: the longest entry of a cluster comes first", () => {
  it("puts the 75-minute entry left of the 35-minute one it overlaps, on a phone too", () => {
    expect(drawn(arranged(["09:50-10:25", "10:00-11:15"], { width: PHONE }))).toEqual(["09:50-10:25 @1/2", "10:00-11:15 @0/2"]);
  });

  it("keeps the others in their order, and the earlier of two equals", () => {
    expect(drawn(arranged(["09:00-10:00", "09:05-10:05", "09:10-12:00"]))).toEqual(["09:00-10:00 @1/3", "09:05-10:05 @2/3", "09:10-12:00 @0/3"]);
    expect(drawn(arranged(["09:00-10:00", "09:05-10:05"]))).toEqual(["09:00-10:00 @0/2", "09:05-10:05 @1/2"]);
  });
});

describe("arrange, rule 4: lanes of at least 28 px, then a +N chip", () => {
  const five = ["09:00-12:00", "09:15-11:15", "09:30-11:00", "10:00-11:00", "10:15-11:45"];

  it("draws three overlapping entries on a phone", () => {
    expect(MIN_LANE_PX).toBe(28);
    expect(drawn(arranged(["09:00-11:00", "09:30-10:30", "10:00-11:30"], { width: PHONE }))).toEqual(["09:00-11:00 @0/3", "09:30-10:30 @1/3", "10:00-11:30 @2/3"]);
  });

  it("draws all five at once on a desktop, and two of them beside the chip on a phone", () => {
    expect(drawn(arranged(five, { width: DESKTOP })).filter((d) => d.endsWith("/5"))).toHaveLength(5);
    const phone = arranged(five, { width: PHONE });
    expect(drawn(phone)).toEqual(["09:00-12:00 @0/2", "09:15-11:15 @1/2", "[09:30-11:00 10:00-11:00 10:15-11:45] +3"]);
    expect(phone.map((i) => i.reservedPx)).toEqual([CHIP_PX, CHIP_PX, CHIP_PX]);
    expect(CHIP_PX - 2).toBeGreaterThanOrEqual(24);
  });

  it("keeps the longest one drawn when it starts last", () => {
    expect(drawn(arranged(["09:00-10:00", "09:05-10:05", "09:10-10:10", "09:15-13:00"], { width: PHONE }))).toEqual(["09:00-10:00 @1/2", "09:15-13:00 @0/2", "[09:05-10:05 09:10-10:10] +2"]);
  });

  it("hides nothing while a kept lane is free: the 14:00 entry takes the one that is empty from 13:00", () => {
    const day = ["09:00-10:00", "09:00-10:00", "09:00-12:00", "09:05-13:00", "12:30-16:00", "14:00-15:00"];
    const items = arranged(day, { width: PHONE });
    expect(drawn(items)).toEqual(["09:00-12:00 @1/2", "09:05-13:00 @0/2", "12:30-16:00 @1/2", "14:00-15:00 @0/2", "[09:00-10:00 09:00-10:00] +2"]);
  });

  it("lists every entry of a gathered stack that finds no lane", () => {
    const items = arranged(["09:00-12:00", "09:00-11:00", "09:00-10:30", "09:00-09:05", "09:05-09:10"], { width: PHONE });
    expect(items.at(-1)).toMatchObject({ kind: "stack", reason: "lanes" });
    expect(listed(items.at(-1)!).map(range)).toEqual(["09:00-10:30", "09:00-09:05", "09:05-09:10"]);
  });

  it("keeps one lane however narrow the column", () => {
    expect(drawn(arranged(["09:00-10:00", "09:30-10:30"], { width: 40 }))).toEqual(["09:00-10:00 @0/1", "[09:30-10:30] +1"]);
  });
});

describe("arrange, rule 5: text starts below any box drawn over it, whatever its lane", () => {
  it("measures from the lowest drawn end above, in another cluster with other lanes", () => {
    // Two lanes above, one full-width entry under them: the second lane's short box reaches into it.
    const items = arranged(["09:00-10:00", "09:50-10:00", "10:00-11:30"]);
    expect(drawn(items)).toEqual(["09:00-10:00 @0/2", "09:50-10:00 @1/2", "10:00-11:30 @0/1"]);
    expect(insets(items)).toEqual([0, 0, 14]);
  });

  it("moves nothing for a box beside it", () => {
    // The ten minutes from 09:50 are drawn to 10:14, in the third lane; the entry from 10:05 is in the second.
    const items = arranged(["09:00-12:00", "09:00-10:05", "09:50-10:00", "10:05-11:30"]);
    expect(drawn(items)).toEqual(["09:00-12:00 @0/3", "09:00-10:05 @1/3", "09:50-10:00 @2/3", "10:05-11:30 @1/3"]);
    expect(insets(items)).toEqual([0, 0, 0, 0]);
  });

  it("moves a chip's text and a stack's text too", () => {
    const chip = arranged(["09:00-09:20", "09:20-11:00", "09:20-10:50", "09:20-10:40", "09:20-10:30"], { width: PHONE });
    expect(chip.at(-1)).toMatchObject({ kind: "stack", reason: "lanes", insetMinutes: 4 });
  });
});

/** Where an item is drawn, in minutes down and pixels across. */
function boxOf(item: Item, { minMinutes, width }: Required<Zoom>) {
  const lane = (width - item.reservedPx) / item.columns;
  const left = item.column * lane;
  return { top: item.startMinute, bottom: Math.max(item.endMinute, item.startMinute + minMinutes), left, right: left + (item.column === item.columns ? item.reservedPx : lane) };
}

const meets = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 0.01 && b.top < a.bottom - 0.01;

/** What stands behind a "+N" although one of the lanes beside it is empty from its top to its drawn end. */
function hiddenBesideAFreeLane(blocks: DayBlock<BlockEntry>[], items: Item[], zoom: Required<Zoom>): string[] {
  // The same day in a column with room for every lane: each entry or stack that would be drawn.
  const all = arrange(blocks, { ...zoom, width: 100_000 });
  return items.filter((i) => i.kind === "stack" && i.reason === "lanes").flatMap((chip) => {
    const drawnItems = items.filter((i) => i !== chip).map((i) => boxOf(i, zoom));
    const behind = all.filter((i) => listed(i).every((b) => listed(chip).includes(b)));
    const lanes = Array.from({ length: chip.columns }, (_, column) => column);
    const isFree = (item: Item, column: number) => !drawnItems.some((box) => meets(box, boxOf({ ...item, column, columns: chip.columns, reservedPx: chip.reservedPx }, zoom)));
    return behind.filter((item) => lanes.some((column) => isFree(item, column))).map((item) => `${range(item)} is behind +N beside a free lane`);
  });
}

/** Everything a reader could complain about on one day: [] means nothing is hidden, covered or invented. */
function complaints(blocks: DayBlock<BlockEntry>[], zoom: Required<Zoom>): string[] {
  const items = arrange(blocks, zoom);
  const out = hiddenBesideAFreeLane(blocks, items, zoom);
  const shown = items.flatMap(listed).map((b) => b.entry.id);
  if ([...shown].sort().join() !== blocks.map((b) => b.entry.id).sort().join()) out.push("an entry is missing or drawn twice");
  const level = (i: Item) => (i.endMinute - i.startMinute >= zoom.minMinutes ? 1 : i.kind === "entry" && i.block.running ? 3 : 2);
  items.forEach((item, at) => {
    const box = boxOf(item, zoom);
    const least = item.column === item.columns ? CHIP_PX : MIN_LANE_PX;
    if (box.right - box.left < least - 0.01) out.push(`${range(item)} is ${box.right - box.left} px wide`);
    if (item.kind === "stack" && item.reason === "short" && item.blocks.some(({ entry: e }) => e.endedAt && e.endedAt.getTime() - e.startedAt.getTime() >= GROUP_UNDER_MINUTES * 60_000)) out.push(`${range(item)} gathers a long entry`);
    if (item.kind === "stack" && item.reason === "short" && item.blocks.some((b) => b.running)) out.push(`${range(item)} gathers the running timer`);
    if (item.kind === "stack" && item.reason === "lanes" && item.blocks.some((b) => b.running)) out.push("the running timer is behind +N");
    // One line of text, under whatever covers the top of the box.
    const text = { ...box, top: box.top + item.insetMinutes, bottom: box.top + item.insetMinutes + zoom.minMinutes };
    if (text.bottom > box.bottom + 0.01) out.push(`${range(item)} has no room for its text`);
    items.forEach((other, i) => {
      // A short running timer is drawn above everything, a short one above a tall one, and otherwise the later above the earlier.
      const above = other !== item && (level(other) === level(item) ? i > at : level(other) > level(item));
      const o = boxOf(other, zoom);
      if (above && meets(o, text)) out.push(`${range(other)} covers the text of ${range(item)}`);
      if (i > at && meets({ ...o, bottom: other.endMinute }, { ...box, bottom: item.endMinute })) out.push(`${range(other)} overlaps ${range(item)} in the same lane`);
    });
  });
  return out;
}

describe("arrange: nothing is hidden, cut or covered", () => {
  // The scenes of the CLK-311 check (tests/e2e/ui-check/scenes.ts there).
  const scenes: Record<string, string[]> = {
    "three overlapping": ["09:00-11:00", "09:30-10:30", "10:00-11:30", "14:00-14:10"],
    "three shorts in a row": ["09:00-09:08", "09:08-09:15", "09:15-09:20", "13:00-16:30"],
    "a packed day": ["07:30-08:00", "08:00-08:45", "08:45-09:00", "09:00-10:00", "10:00-10:25", "10:25-11:00", "11:00-12:00", "12:00-12:20", "13:00-14:30", "14:30-14:40", "14:45-16:00", "16:00-16:30", "16:30-17:30", "18:00-18:40"],
    "five at once": ["09:00-12:00", "09:15-11:15", "09:30-11:00", "10:00-11:00", "10:15-11:45"],
    "one minute, then a workshop": ["10:00-10:01", "11:00-16:00"],
    "a short touching a long one": ["09:00-09:05", "09:05-12:00"],
    "a short, then half an hour": ["09:00-09:05", "09:10-09:40"],
    "three shorts beside a long one": ["09:00-12:00", "09:00-09:05", "09:05-09:10", "09:10-09:15"],
    "a short with a gap": ["09:00-09:05", "09:15-10:00"],
    "two long ones overlap": ["09:50-10:25", "10:00-11:15"],
  };
  const zooms = [2, 4, 6, 12, 24, 48];

  it.each(Object.entries(scenes))("%s, at every zoom and on a phone and a desktop", (_, times) => {
    for (const minMinutes of zooms) for (const width of [PHONE, DESKTOP, 270, WIDE]) expect(complaints(dayOf(times), { minMinutes, width }), `${minMinutes} min, ${width} px`).toEqual([]);
  });

  // Rule 1's exception: a running timer is never gathered into a stack of shorts, so the now line runs behind its text.
  const timers: [name: string, finished: string[], startedAt: string, now: string, atPhone: string[]][] = [
    ["right after a 5-minute entry", ["10:00-10:05"], "10:05:00", "10:12:00", ["10:00-10:05 @1/2", "10:05-10:12 @0/2"]],
    ["right after three short ones", ["09:50-09:55", "09:55-10:00", "10:00-10:05"], "10:05:00", "10:12:00", ["[09:50-09:55 09:55-10:00 10:00-10:05] short @1/2", "10:05-10:12 @0/2"]],
    ["less than a minute ago, after a short one", ["10:00-10:05"], "10:05:00", "10:05:30", ["10:00-10:05 @0/2", "10:05-10:06 @1/2"]],
    ["before a short one added by hand that overlaps it", ["10:07-10:11"], "10:05:00", "10:12:00", ["10:05-10:12 @0/2", "10:07-10:11 @1/2"]],
  ];
  it.each(timers)("a timer started %s keeps its own block", (_, finished, startedAt, now, atPhone) => {
    const list = finished.map((t) => entry(`${DAY}T${t.slice(0, 5)}:00Z`, `${DAY}T${t.slice(6)}:00Z`));
    const blocks = layoutDay([...list, entry(`${DAY}T${startedAt}Z`, null)], DAY, opts("UTC", new Date(`${DAY}T${now}Z`)));
    expect(drawn(arrange(blocks, { minMinutes: MIN_BLOCK_PX, width: PHONE }))).toEqual(atPhone);
    for (const minMinutes of zooms) expect(complaints(blocks, { minMinutes, width: PHONE }), `${minMinutes} minutes`).toEqual([]);
  });

  // Rule 4's exception: a running timer always gets a lane, and another entry goes behind "+N" instead.
  it.each([
    ["a phone's two lanes: the longest entry keeps the first", PHONE, ["09:00-12:00 @0/2", "10:00-10:40 @1/2", "[09:15-11:30 09:30-11:00] +2"]],
    ["one lane: the timer takes it", 77, ["10:00-10:40 @0/1", "[09:00-12:00 09:15-11:30 09:30-11:00] +3"]],
  ])("a running timer beside three long entries keeps a lane in %s", (_, width, expected) => {
    const long = [["09:00", "12:00"], ["09:15", "11:30"], ["09:30", "11:00"]].map(([from, to]) => entry(`${DAY}T${from}:00Z`, `${DAY}T${to}:00Z`));
    const blocks = layoutDay([...long, entry(`${DAY}T10:00:00Z`, null)], DAY, opts("UTC", new Date(`${DAY}T10:40:00Z`)));
    expect(drawn(arrange(blocks, { minMinutes: MIN_BLOCK_PX, width }))).toEqual(expected);
    for (const minMinutes of zooms) expect(complaints(blocks, { minMinutes, width }), `${minMinutes} minutes`).toEqual([]);
  });

  it("holds for five hundred made-up days: other zones, clock changes, seconds, zero-length and overnight entries, a running timer", () => {
    // A small fixed generator: the same days on every run.
    let seed = 394;
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    const pick = <T>(from: readonly T[]) => from[random(from.length)]!;
    for (let day = 0; day < 500; day++) {
      const [date, timeZone] = pick([[DAY, "UTC"], ["2026-03-08", "America/New_York"], ["2026-11-01", "America/New_York"], ["2026-10-04", "Australia/Lord_Howe"]] as const);
      const first = Date.parse(`${date}T00:00:00Z`) - 120 * 60_000 + random(18 * 60) * 60_000;
      const spread = pick([20, 90, 300, 1400]);
      const list = Array.from({ length: pick([2, 6, 12, 30]) }, () => {
        const start = first + random(spread) * 60_000 + pick([0, 0, random(60)]) * 1000;
        const minutes = pick([0, random(15), 15 + random(10), 15 + random(60), 60 + random(240)]);
        return entry(new Date(start).toISOString(), new Date(start + minutes * 60_000).toISOString());
      });
      // On half of the days a timer runs, started from no time to five hours ago.
      const now = new Date(first + random(spread) * 60_000 + random(60) * 1000);
      const running = random(2) ? [entry(new Date(now.getTime() - pick([0, 30, 600, 2000, 18_000]) * 1000).toISOString(), null)] : [];
      const zoom = { minMinutes: pick(zooms), width: pick([77, PHONE, DESKTOP, 270, WIDE]) };
      const blocks = layoutDay([...list, ...running], date, opts(timeZone, now));
      expect(complaints(blocks, zoom), `day ${day}: ${blocks.map(range).join(" ")} at ${JSON.stringify(zoom)}`).toEqual([]);
    }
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
    const items = arrange(layoutDay([first, second], "2026-11-01", ny), { minMinutes: MIN_BLOCK_PX, width: WIDE });
    expect(items.map((i) => i.columns)).toEqual([2, 2]);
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
