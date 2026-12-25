// @vitest-environment jsdom
// The per-month chart: the year where months need it (B05).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import { FormatProvider } from "@/lib/format/provider";
import { chartBuckets } from "@/lib/reports/chart";
import { SummaryBarChart } from "./summary-bar-chart";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const show = (from: string, to: string) => {
  const { unit, buckets } = chartBuckets(from, to, 1);
  return render(
    createElement(
      FormatProvider,
      { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } },
      createElement(SummaryBarChart, { unit, buckets: buckets.map((b) => ({ ...b, seconds: 3600, billableSeconds: 0 })), totals: null }),
    ),
  );
};
const bars = () => screen.getAllByTestId("chart-bar");
const reading = () => screen.queryByTestId("chart-tooltip")?.firstElementChild?.textContent ?? null;

describe("a range over two years (B05)", () => {
  it("names the year in every bar and every row of the table", () => {
    show("2025-09-15", "2026-02-10");
    expect(bars().map((b) => b.getAttribute("aria-label")!.split(":")[0])).toEqual([
      "Sep 15, 2025 – Sep 30, 2025",
      "October 2025",
      "November 2025",
      "December 2025",
      "January 2026",
      "Feb 1, 2026 – Feb 10, 2026",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Show as table" }));
    expect(screen.getAllByRole("rowheader").map((h) => h.textContent)).toContain("Sep 15, 2025 – Sep 30, 2025");
  });

  it("writes the year on the axis, under the first month and where it changes", () => {
    const { container } = show("2025-09-15", "2026-02-10");
    const labels = [...container.querySelectorAll("[data-testid=chart-axis] > span")].map((s) => [...new Set([...s.querySelectorAll("span")].map((t) => t.textContent))].join(" "));
    expect(labels).toEqual(["Sep 2025", "Oct", "Nov", "Dec", "Jan 2026", "Feb"]);
  });

  it("leaves the year off within one year", () => {
    show("2026-01-15", "2026-06-10");
    expect(bars()[0]!.getAttribute("aria-label")).toMatch(/^Jan 15 – Jan 31: /);
  });
});

