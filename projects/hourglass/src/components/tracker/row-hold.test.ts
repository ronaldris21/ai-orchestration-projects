import { describe, expect, it } from "vitest";
import type { EntryView } from "./entry-row";
import { placeHeld, withPatches, type Held } from "./row-hold";

const entry = (id: string, start: string, description = id): EntryView => ({
  id,
  description,
  billable: false,
  startedAt: new Date(start),
  endedAt: new Date(new Date(start).getTime() + 3_600_000),
  durationSeconds: 3600,
  project: null,
  tags: [],
});

const was = entry("a", "2026-12-05T09:00:00Z");
const moved = entry("a", "2026-12-04T09:00:00Z", "moved");
const b = entry("b", "2026-12-03T09:00:00Z");
const held: Held = { a: { at: was.startedAt, entry: was, workspaceId: "w", open: 1 } };

describe("placeHeld (CLK-413)", () => {
  it("is the list itself when nothing is held", () => {
    const list = [moved, b];
    expect(placeHeld(list, {}, "w", []).placed).toBe(list);
  });

  it("is the list itself while every held row is where the list has it: opening an editor groups nothing again", () => {
    const list = [{ ...was, description: "renamed" }, b];
    expect(placeHeld(list, held, "w", []).placed).toBe(list);
  });

  it("keeps a held row under the start it had, showing the newest entry", () => {
    const { placed, current } = placeHeld([moved, b], held, "w", []);
    expect(placed.map((e) => [e.id, e.startedAt])).toEqual([["a", was.startedAt], ["b", b.startedAt]]);
    expect(placed[1]).toBe(b);
    expect(current.get("a")).toBe(moved);
  });

  it("lists a row the list lost under the start it was held at, which its entry may not have", () => {
    const later: Held = { a: { at: was.startedAt, entry: moved, workspaceId: "w", open: 1 } };
    expect(placeHeld([b], later, "w", []).placed.map((e) => e.startedAt)).toEqual([b.startedAt, was.startedAt]);
  });

  it("shows what this tab learnt of a held row the list lost, still under the start it is held at (CLK-422)", () => {
    const { placed, current } = placeHeld([b], withPatches(held, { a: { startedAt: moved.startedAt } }), "w", []);
    expect(current.get("a")!.startedAt).toEqual(moved.startedAt);
    expect(placed.map((e) => e.startedAt)).toEqual([b.startedAt, was.startedAt]);
  });

  it("keeps a held row the list no longer has, but not one this tab removed", () => {
    expect(placeHeld([b], held, "w", []).placed).toEqual([b, was]);
    expect(placeHeld([b], held, "w", ["a"]).placed).toEqual([b]);
  });

  it("never brings a held row into another workspace's list", () => {
    expect(placeHeld([b], held, "other", []).placed).toEqual([b]);
  });
});
