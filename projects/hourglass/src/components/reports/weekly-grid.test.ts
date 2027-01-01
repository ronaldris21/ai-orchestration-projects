// @vitest-environment jsdom
// B13: the grouping controls stay the same element when the week empties or fills, so focus stays on them.
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFormatter, DEFAULT_PREFERENCES } from "@/lib/format";
import type { WeeklyReport } from "@/server/reports";
import { WeeklyGrid } from "./weekly-grid";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const days = ["2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14", "2026-03-15"];
const none = days.map(() => 0);
const empty: WeeklyReport = { days, rows: [], dayTotals: none, totalSeconds: 0 };
const filled: WeeklyReport = { days, rows: [{ key: "u1", label: "Ada", color: null, secondary: null, days: none, totalSeconds: 0 }], dayTotals: none, totalSeconds: 0 };
const grid = (report: WeeklyReport) =>
  createElement(WeeklyGrid, { report, group: "user", filtered: false, fmt: createFormatter({ ...DEFAULT_PREFERENCES, timeZone: "UTC" }), grouping: createElement("button", null, "Project"), action: createElement("a", null, "Export") });

describe("WeeklyGrid", () => {
  it.each([
    ["empties", filled, empty],
    ["fills", empty, filled],
  ])("keeps focus on the grouping control when the week %s", (_name, before, after) => {
    const { rerender } = render(grid(before));
    const control = screen.getByRole("button", { name: "Project" });
    control.focus();
    rerender(grid(after));
    expect(document.activeElement).toBe(control);
  });
});
