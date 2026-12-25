// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { DatePicker } from "./date-picker";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(cleanup);

const text = (date: string, today: string) => {
  cleanup();
  render(createElement(DatePicker, { view: "week", date, today, weekStartsOn: 1, slot: 60 }));
  return screen.getByTestId("calendar-range").textContent;
};

it.each([
  ["this week", "2026-12-25", "2026-12-25", "This week Dec 21 – 27"],
  ["last week", "2026-12-16", "2026-12-25", "Last week Dec 14 – 20"],
  ["this week over two months", "2026-12-02", "2026-12-02", "This week Nov 30 – Dec 6"],
  ["this week over two years", "2026-12-30", "2026-12-30", "This week Dec 28, 2026 – Jan 3, 2027"],
  ["last week over two years", "2026-12-30", "2027-01-05", "Last week Dec 28, 2026 – Jan 3, 2027"],
  ["last week, all of it in the year before", "2023-12-27", "2024-01-01", "Last week Dec 25 – 31, 2023"],
])("names the days of %s beside the preset", (_, date, today, want) => {
  expect(text(date, today)).toBe(want);
  expect(screen.getByRole("button", { name: `Select dates: ${want.replace(/^(\w+ week) /, "$1, ")}` })).toBeTruthy();
});

it("keeps both years of a week that ends in this one", () => {
  expect(text("2026-12-30", "2027-03-01")).toBe("Dec 28, 2026 – Jan 3, 2027");
  // The last year is never the part that a phone hides here.
  expect(screen.getByTestId("calendar-range").querySelector(".max-sm\\:sr-only")).toBeNull();
});
