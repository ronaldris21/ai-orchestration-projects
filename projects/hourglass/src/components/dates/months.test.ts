// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Months } from "./months";

afterEach(cleanup);

const show = () =>
  render(createElement(Months, { isSelected: () => false, anchor: "2026-03-09", today: "2026-03-09", weekStartsOn: 1, wholeWeek: false, selectedRef: null, onPick: vi.fn() }));

describe("Months", () => {
  // The left month shows the "earlier" arrow and the right one the "later" arrow; the other two are hidden by CSS.
  it.each([
    ["Show earlier month", 0, "February 2026"],
    ["Show later month", 1, "April 2026"],
  ] as const)("keeps the pressed arrow where it was: %s", (name, column, shown) => {
    show();
    const arrow = screen.getAllByRole("button", { name })[column]!;
    arrow.focus();
    fireEvent.click(arrow);
    expect(screen.getByRole("grid", { name: shown })).toBeTruthy();
    expect(screen.getAllByRole("button", { name })[column]).toBe(document.activeElement);
  });
});
