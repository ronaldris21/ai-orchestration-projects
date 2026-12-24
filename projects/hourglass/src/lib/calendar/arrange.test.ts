import { describe, expect, it } from "vitest";
import { arrangeDay } from "./arrange";
import { layoutDay, type BlockEntry } from "./layout";

const DAY = "2026-03-11";
const opts = { timeZone: "UTC", now: new Date("2026-03-11T23:00:00Z") };

function entry(id: string, start: string, end: string | null): BlockEntry {
  const startedAt = new Date(`${DAY}T${start}:00Z`);
  const endedAt = end === null ? null : new Date(`${DAY}T${end}:00Z`);
  return { id, startedAt, endedAt, durationSeconds: endedAt && (endedAt.getTime() - startedAt.getTime()) / 1000 };
}

const arrange = (entries: BlockEntry[], maxLanes = 4, minMinutes = 24) => arrangeDay(layoutDay(entries, DAY, opts), { maxLanes, minMinutes });
const ids = (items: { entry: BlockEntry }[]) => items.map((i) => i.entry.id);

describe("arrangeDay: lanes that fit", () => {
  const cluster = [entry("a", "09:00", "11:00"), entry("b", "09:15", "10:00"), entry("c", "09:30", "10:30"), entry("d", "09:45", "10:15")];

  it("draws every entry when the lanes fit", () => {
    const { blocks, chips } = arrange(cluster, 4);
    expect(chips).toEqual([]);
    expect(blocks.map((b) => [b.entry.id, b.column, b.columns])).toEqual([["a", 0, 4], ["b", 1, 4], ["c", 2, 4], ["d", 3, 4]]);
  });

  it("keeps maxLanes - 1 lanes and stands the rest behind a chip in the last one", () => {
    const { blocks, chips } = arrange(cluster, 2);
    expect(blocks.map((b) => [b.entry.id, b.column, b.columns])).toEqual([["a", 0, 2]]);
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({ kind: "more", column: 1, columns: 2, startMinute: 555, endMinute: 630 });
    expect(ids(chips[0]!.blocks)).toEqual(["b", "c", "d"]);
  });

  it("makes one chip per stretch of overflow", () => {
    const e = [entry("a", "09:00", "14:00"), entry("b", "09:00", "10:00"), entry("c", "09:00", "09:45"), entry("d", "12:00", "13:00"), entry("e", "12:00", "12:30")];
    const { chips } = arrange(e, 2);
    expect(chips.map((c) => ids(c.blocks).sort())).toEqual([["b", "c"], ["d", "e"]]);
  });
});

describe("arrangeDay: short entries", () => {
  it("turns a run of short back-to-back entries into one chip", () => {
    const { blocks, chips } = arrange([entry("a", "14:00", "14:05"), entry("b", "14:05", "14:10"), entry("c", "14:10", "14:12"), entry("d", "15:00", "16:00")]);
    expect(ids(blocks)).toEqual(["d"]);
    expect(chips).toEqual([expect.objectContaining({ kind: "short", startMinute: 840, endMinute: 852, columns: 1 })]);
  });

  it("separates them again once a minute is tall enough", () => {
    const { blocks, chips } = arrange([entry("a", "14:00", "14:05"), entry("b", "14:05", "14:10")], 4, 5);
    expect(ids(blocks)).toEqual(["a", "b"]);
    expect(chips).toEqual([]);
  });

  it("keeps one short entry before a long one and says how much of the long one its box covers", () => {
    const { blocks, chips } = arrange([entry("a", "10:00", "10:10"), entry("b", "10:10", "12:00")]);
    expect(chips).toEqual([]);
    expect(blocks.map((b) => [b.entry.id, b.coveredMinutes])).toEqual([["a", 0], ["b", 14]]);
  });

  it("never folds the running timer into a chip", () => {
    const { blocks } = arrange([entry("a", "22:50", "22:55"), entry("r", "22:55", null)]);
    expect(ids(blocks)).toEqual(["a", "r"]);
  });
});
