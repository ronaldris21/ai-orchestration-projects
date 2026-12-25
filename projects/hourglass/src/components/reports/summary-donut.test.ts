// @vitest-environment jsdom
// What the donut says in words and numbers: "Other" for tags (B04) and the slices too thin to number inside (B20).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import { FormatProvider } from "@/lib/format/provider";
import type { Group } from "@/lib/reports/summary-url";
import { SummaryDonut } from "./summary-donut";

afterEach(cleanup);

const HOUR = 3600;
const groups = (seconds: number[], color: string | null) =>
  seconds.map((s, i) => ({ key: `k${i}`, label: `Group ${i}`, color, secondary: null, seconds: s, billableSeconds: 0, children: [] }));
const show = (grouping: Group, seconds: number[], totalSeconds: number, color: string | null = null) =>
  render(createElement(FormatProvider, { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } }, createElement(SummaryDonut, { groups: groups(seconds, color), totalSeconds, grouping })));
const legend = () => screen.getAllByTestId("donut-legend-row");
const slices = () => screen.getAllByTestId("donut-slice");

describe("Other", () => {
  // Ten tags on the same hour of work: the two folded ones add up to two hours, in a report of one.
  it("carries no duration and no share for tags, in the legend and in the tooltip (B04)", () => {
    show("tag", Array<number>(10).fill(HOUR), HOUR);
    const other = legend()[8]!;
    expect(other.textContent).toBe("9Other (2 tags)");
    fireEvent.pointerEnter(other);
    expect(screen.getByTestId("donut-tooltip").textContent).toBe("Other (2 tags)");
  });

  it("keeps an arc as long as its tags together", () => {
    show("tag", Array<number>(10).fill(HOUR), HOUR);
    const dash = (i: number) => Number.parseFloat(slices()[i]!.getAttribute("stroke-dasharray")!);
    // Each arc gives up the same gap (0.8 of the ring's 100).
    expect(dash(8) + 0.8).toBeCloseTo(2 * (dash(0) + 0.8));
  });

  it("keeps its duration and share where the groups don't overlap", () => {
    show("project", Array<number>(10).fill(HOUR), 10 * HOUR);
    expect(legend()[8]!.textContent).toBe("9Other (2 projects)2:00:0020.0%");
  });

  it("counts one folded group in the singular", () => {
    show("tag", Array<number>(9).fill(HOUR), HOUR);
    expect(legend()[8]!.textContent).toBe("9Other (1 tag)");
  });
});

describe("thin slices", () => {
  it("numbers every slice, the thin ones too (B20)", () => {
    const { container } = show("client", [91 * HOUR, 3 * HOUR, 3 * HOUR, 3 * HOUR], 100 * HOUR);
    expect([...container.querySelectorAll("svg text")].map((t) => t.textContent)).toEqual(["1", "2", "3", "4"]);
  });

  it("draws a thin slice solid, even when its colour repeats", () => {
    show("project", [97 * HOUR, 3 * HOUR], 100 * HOUR, "#2563eb");
    expect(slices()[1]!.style.stroke).not.toContain("url(");
    expect(legend()[1]!.querySelector(".border-dashed")).toBeNull();
  });
});
