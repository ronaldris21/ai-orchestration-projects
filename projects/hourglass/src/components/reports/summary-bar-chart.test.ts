// @vitest-environment jsdom
// The per-month chart: the year where months need it (B05), and reading it by touch.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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

describe("by touch", () => {
  /** Twelve months over 120px: each column is 10px wide, far under a finger. */
  function showYear() {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, width: 120 } as DOMRect);
    show("2025-01-01", "2025-12-31");
  }
  const touch = (target: Element, clientX: number) => fireEvent.pointerDown(target, { clientX, pointerType: "touch" });
  const plot = () => screen.getByRole("group", { name: "Time per month" });

  it("reads the column under the finger, and keeps the reading once the finger lifts", () => {
    showYear();
    touch(bars()[0]!, 55);
    expect(reading()).toBe("June 2025");
    fireEvent.pointerOut(plot(), { pointerType: "touch", relatedTarget: document.body });
    expect(reading()).toBe("June 2025");
    fireEvent.pointerMove(bars()[0]!, { clientX: 75, pointerType: "touch" });
    expect(reading()).toBe("August 2025");
    touch(document.body, 0);
    expect(reading()).toBeNull();
  });

  it("clears on leaving only for a mouse", () => {
    showYear();
    fireEvent.pointerMove(bars()[0]!, { clientX: 5, pointerType: "mouse" });
    expect(reading()).toBe("January 2025");
    fireEvent.pointerOut(plot(), { pointerType: "mouse", relatedTarget: document.body });
    expect(reading()).toBeNull();
  });

  it("steps through the months with Previous and Next", () => {
    showYear();
    touch(bars()[0]!, 55);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(reading()).toBe("July 2025");
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(reading()).toBe("May 2025");
  });

  it("has no steppers for eleven bars or fewer", () => {
    show("2025-01-01", "2025-11-30");
    expect(within(screen.getByTestId("summary-chart")).queryByRole("button", { name: "Next" })).toBeNull();
  });
});
