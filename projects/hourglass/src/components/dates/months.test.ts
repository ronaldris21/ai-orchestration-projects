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

  const day = (name: string) => screen.getByRole("button", { name });

  it("leaves the focus on an arrow pressed after a key that moved nothing", () => {
    show();
    const first = day("Monday, March 9, 2026"); // the first day of its week, and where the focus starts
    first.focus();
    fireEvent.keyDown(first, { key: "Home" });
    const arrow = screen.getAllByRole("button", { name: "Show later month" })[1]!;
    arrow.focus();
    fireEvent.click(arrow);
    expect(arrow).toBe(document.activeElement);
  });

  it("brings the focus back to the day it started on after another one was picked", () => {
    show(); // the picker stays open after a pick, as a range picker does
    const picked = day("Tuesday, March 10, 2026");
    picked.focus();
    fireEvent.click(picked);
    fireEvent.keyDown(picked, { key: "ArrowLeft" });
    expect(day("Monday, March 9, 2026")).toBe(document.activeElement);
  });
});
