// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import { FormatProvider } from "@/lib/format/provider";
import { WeekField, type WeekNav } from "./week-field";

const router = { push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

beforeEach(() => {
  router.push.mockReset();
  window.matchMedia = vi.fn().mockReturnValue({ matches: true });
});
afterEach(cleanup);

/** The week of Monday March 9, 2026, shown to someone whose today is in the week of March 23. */
const field = (nav: WeekNav, typedLabel?: string, from = "2026-03-09", label = "Mar 9 – Mar 15, 2026") =>
  createElement(FormatProvider, { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } }, createElement(WeekField, { from, today: "2026-03-25", label, typedLabel, nav }));
const show = (nav: WeekNav, typedLabel?: string) => render(field(nav, typedLabel));
const open = () => {
  fireEvent.click(screen.getByRole("button", { name: "Select dates: Mar 9 – Mar 15, 2026" }));
  return within(screen.getByRole("dialog", { name: "Choose dates" }));
};
const typeAndGo = (label: string, date: string) => {
  const dialog = open();
  fireEvent.change(dialog.getByLabelText(label), { target: { value: date } });
  fireEvent.click(dialog.getByRole("button", { name: "Go" }));
};

describe("WeekField", () => {
  it("draws the arrows as links when weeks have addresses", () => {
    show({ href: (first) => `/w?week=${first}` });
    expect(screen.getByRole("link", { name: "Previous week" }).getAttribute("href")).toBe("/w?week=2026-03-02");
    expect(screen.getByRole("link", { name: "Next week" }).getAttribute("href")).toBe("/w?week=2026-03-16");
  });

  it("says another week in a live line that is not part of a control", () => {
    const { container, rerender } = show({ go: vi.fn() });
    // A button's content is not read as a live region: only a line outside every control is.
    const live = [...container.querySelectorAll("[aria-live]")].filter((line) => !line.closest("button"));
    expect(live.map((line) => line.textContent)).toEqual(["Mar 9 – Mar 15, 2026"]);
    rerender(field({ go: vi.fn() }, undefined, "2026-03-16", "Mar 16 – Mar 22, 2026"));
    expect(live[0]!.textContent).toBe("Mar 16 – Mar 22, 2026");
  });

  it("draws them as buttons that hand over the week's first day", () => {
    const go = vi.fn();
    show({ go });
    fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(go.mock.calls).toEqual([["2026-03-02"], ["2026-03-16"]]);
  });

  it("goes to the week that holds a typed date, however far back (B17)", () => {
    const go = vi.fn();
    show({ go });
    typeAndGo("Go to date", "2024-02-01");
    expect(go).toHaveBeenCalledWith("2024-01-29");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("hands over the day itself where its week starts before the first date there is", () => {
    const go = vi.fn();
    show({ go });
    typeAndGo("Go to date", "2000-01-01");
    expect(go).toHaveBeenCalledWith("2000-01-01");
  });

  it("stays open and says so for a date that is not one", () => {
    const go = vi.fn();
    show({ go }, "Go to the week of");
    typeAndGo("Go to the week of", "");
    expect(screen.getByRole("alert").textContent).toBe("Pick a valid date.");
    expect(screen.getByRole("dialog", { name: "Choose dates" })).toBeTruthy();
    expect(go).not.toHaveBeenCalled();
  });

  it('asks for the link without a date on "This week", and for the dated one on "Last week"', () => {
    show({ href: (first) => `/w?week=${first}` });
    fireEvent.click(open().getByRole("button", { name: "This week" }));
    fireEvent.click(open().getByRole("button", { name: "Last week" }));
    expect(router.push.mock.calls).toEqual([["/w?week="], ["/w?week=2026-03-16"]]);
  });
});
