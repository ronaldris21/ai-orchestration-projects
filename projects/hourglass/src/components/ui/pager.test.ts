// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Pager } from "./pager";

afterEach(cleanup);

type Props = Parameters<typeof Pager>[0];
const props = (over: Partial<Props> = {}): Props => ({ page: 2, pageCount: 25, pageSize: 50, count: 1240, path: "/things", query: "", ...over });

// Outside the Next bundler next/link is the Pages Router's, which only takes over a click when it finds that router. Its
// onNavigate contract is the App Router's.
const router = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(() => Promise.resolve()), isLocaleDomain: false };
const pager = (over: Partial<Props> = {}) => createElement(RouterContext.Provider, { value: router as never }, createElement(Pager, props(over)));

const previous = () => screen.getByRole("link", { name: "Previous" });
const next = () => screen.getByRole("link", { name: "Next" });
const isOff = (link: HTMLElement) => link.getAttribute("aria-disabled") === "true";

describe("Pager", () => {
  it("says which rows are shown, of how many, and which page", () => {
    render(pager({ rangeTestId: "range" }));
    expect(screen.getByTestId("range").textContent).toBe("Showing 51–100 of 1,240");
    expect(screen.getByRole("navigation", { name: "Pages" }).textContent).toContain("Page 2 of 25");
  });

  it("stops the range at the total on the last page, and writes thousands with a separator", () => {
    render(pager({ page: 25, rangeTestId: "range" }));
    expect(screen.getByTestId("range").textContent).toBe("Showing 1,201–1,240 of 1,240");
    cleanup();
    render(pager({ page: 1000, pageCount: 1000, count: 50_000 }));
    expect(screen.getByRole("navigation").textContent).toContain("Page 1,000 of 1,000");
  });

  it.each([0, 1, 50])("shows nothing when %d rows fit on one page", (count) => {
    const { container } = render(pager({ page: 1, pageCount: 1, count }));
    expect(container.textContent).toBe("");
  });

  it("links to the pages around this one, keeping the query and leaving page 1 out of the URL", () => {
    render(pager({ query: "q=a+b&status=all" }));
    expect(previous().getAttribute("href")).toBe("/things?q=a+b&status=all");
    expect(next().getAttribute("href")).toBe("/things?q=a+b&status=all&page=3");
    cleanup();
    render(pager({ page: 3 }));
    expect(previous().getAttribute("href")).toBe("/things?page=2");
    cleanup();
    render(pager());
    expect(previous().getAttribute("href")).toBe("/things");
  });

  it("disables Previous on the first page and Next on the last", () => {
    render(pager({ page: 1 }));
    expect([isOff(previous()), isOff(next())]).toEqual([true, false]);
    cleanup();
    render(pager({ page: 25 }));
    expect([isOff(previous()), isOff(next())]).toEqual([false, true]);
    // It looks and hovers like a disabled button.
    expect(next().className.split(" ")).toContain("aria-disabled:pointer-events-none");
  });

  it("hands a click to onNavigate when given one, and a disabled end does nothing", () => {
    const onNavigate = vi.fn();
    render(pager({ page: 1, onNavigate }));
    // A refused default is what keeps a disabled link from loading anything.
    expect(fireEvent.click(previous())).toBe(false);
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.click(next());
    expect(onNavigate.mock.calls).toEqual([["/things?page=2"]]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("leaves a click to the router when there is no onNavigate", () => {
    render(pager({ page: 1 }));
    fireEvent.click(next());
    expect(router.push).toHaveBeenCalledOnce();
  });

  it("keeps the keyboard focus on a control that reaches the end", () => {
    const { rerender } = render(pager({ page: 2, pageCount: 3, count: 120 }));
    const link = next();
    link.focus();
    rerender(pager({ page: 3, pageCount: 3, count: 120 }));
    expect(document.activeElement).toBe(link);
    expect(isOff(link)).toBe(true);
  });

  it("gives both controls a 44 px target on a phone, named for a screen reader", () => {
    render(pager());
    for (const link of [previous(), next()]) {
      expect(link.className.split(" ")).toContain("max-md:size-11");
      // The word stays for a screen reader where only the arrow is seen.
      expect(link.querySelector("span")!.className).toBe("max-md:sr-only");
      expect(link.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    }
  });
});
