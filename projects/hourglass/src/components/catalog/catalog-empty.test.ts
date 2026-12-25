// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CatalogEmpty } from "./catalog-empty";
import { useListFilters } from "./use-list-filters";

/** A router whose navigation stays pending, so that `window.location` holds the old URL, as while the server renders. */
const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/things", useSearchParams: () => new URLSearchParams(window.location.search) }));

type LinkProps = { href: string; scroll?: boolean; onNavigate?: (e: { preventDefault: () => void }) => void };
/** Next's link: a plain click asks `onNavigate` first and goes to `href` unless that says no. */
vi.mock("next/link", () => ({
  default: ({ href, onNavigate, ...rest }: LinkProps) =>
    createElement("a", {
      ...rest,
      scroll: undefined,
      href,
      onClick: (click: React.MouseEvent) => {
        click.preventDefault();
        let stopped = false;
        onNavigate?.({ preventDefault: () => (stopped = true) });
        if (!stopped) router.push(href);
      },
    }),
}));

const landings: (() => void)[] = [];
const pending = () => new Promise<void>((resolve) => landings.push(resolve));

beforeEach(() => {
  vi.useFakeTimers();
  router.replace.mockReset().mockImplementation(pending);
  router.push.mockReset();
  window.history.replaceState(null, "", "/things?q=zzz");
});
afterEach(async () => {
  await act(async () => landings.splice(0).forEach((done) => done())); // a transition left pending would hold up the next test's
  vi.useRealTimers();
  cleanup();
});

function NoMatch() {
  const filters = useListFilters("zzz");
  return createElement(
    "div",
    null,
    createElement("input", { "aria-label": "Search", value: filters.query, onChange: (e: React.ChangeEvent<HTMLInputElement>) => filters.setQuery(e.target.value) }),
    createElement(CatalogEmpty, { noun: "things", status: "active", search: "zzz", filters, first: { description: "" } }),
  );
}

describe("CatalogEmpty", () => {
  it("keeps the archived filter when the search is typed in before the link's page has landed (B08)", () => {
    render(createElement(NoMatch));
    fireEvent.click(screen.getByRole("link", { name: "archived list" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search" }), { target: { value: "zzzy" } });
    act(() => vi.advanceTimersByTime(250));
    const asked = new URL(router.replace.mock.lastCall![0] as string, "http://x.test");
    expect(Object.fromEntries(asked.searchParams)).toEqual({ status: "archived", q: "zzzy" });
  });
});
