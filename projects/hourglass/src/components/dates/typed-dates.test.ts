// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { TypedDates } from "./typed-dates";

afterEach(cleanup);

it("hands over a range earliest first, when From is typed after To", () => {
  const onApply = vi.fn();
  render(createElement(TypedDates, { labels: ["From", "To"], values: ["2026-03-01", "2026-03-31"], onApply }));
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-05-02" } });
  fireEvent.click(screen.getByRole("button", { name: "Go" }));
  expect(onApply).toHaveBeenCalledWith(["2026-03-31", "2026-05-02"]);
});
