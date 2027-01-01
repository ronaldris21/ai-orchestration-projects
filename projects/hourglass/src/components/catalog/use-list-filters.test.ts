// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useListFilters } from "./use-list-filters";

/**
 * A router whose navigation lands only when `land` is called: until then the transition is pending and
 * `window.location` still holds the old URL, as while the server renders.
 */
const router = { replace: vi.fn(), push: vi.fn() };
/** The address the page on screen was drawn for, when the live one has already moved on. */
let drawn: URL | null = null;
const rendered = () => drawn ?? new URL(window.location.href);
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => rendered().pathname,
  useSearchParams: () => rendered().searchParams,
}));

const landings: (() => void)[] = [];
const land = () =>
  act(async () => {
    landings.splice(0).forEach((done) => done());
  });

beforeEach(() => {
  drawn = null;
  vi.useFakeTimers();
  router.replace.mockReset();
  router.push.mockReset();
  router.replace.mockImplementation(
    (url: string) =>
      new Promise<void>((resolve) => {
        landings.push(() => {
          window.history.replaceState(null, "", url);
          resolve();
        });
      }),
  );
  window.history.replaceState(null, "", "/things");
});
afterEach(async () => {
  await land(); // a transition left pending would hold up the next test's
  vi.useRealTimers();
  cleanup();
});

const lastUrl = () => new URL(router.replace.mock.lastCall![0] as string, "http://x.test");
const at = (url: string) => window.history.replaceState(null, "", url);
/** Back or Forward: the address changes and says so, before the page for it has arrived. */
const history = (url: string) =>
  act(() => {
    at(url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
const written = () => router.replace.mock.calls.length + router.push.mock.calls.length;
const address = () => window.location.pathname + window.location.search;

describe("useListFilters", () => {
  it("keeps the first of two quick changes while the URL still shows neither (B08)", () => {
    // The first navigation is still on its way when the second is asked for.
    const { result } = renderHook(() => useListFilters(""));
    act(() => result.current.setStatus("archived"));
    act(() => result.current.setQuery("acme"));
    act(() => vi.advanceTimersByTime(250));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ status: "archived", q: "acme" });
  });

  it("keeps a change made the moment the page is there, before React's late effects have run", () => {
    // A layout effect stands for a person who is faster than them: on a busy machine they run well after the page shows.
    const { result } = renderHook(() => {
      const filters = useListFilters("");
      // eslint-disable-next-line react-hooks/exhaustive-deps -- once, in the first commit
      useLayoutEffect(() => filters.setStatus("archived"), []);
      return filters;
    });
    act(() => result.current.setQuery("acme"));
    act(() => vi.advanceTimersByTime(250));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ status: "archived", q: "acme" });
  });

  it("goes back to the live URL once a navigation has landed, so Back leaves nothing behind", async () => {
    const { result } = renderHook(() => useListFilters(""));
    act(() => result.current.setStatus("archived"));
    await land();
    history("/things"); // Back
    act(() => result.current.setQuery("acme"));
    act(() => vi.advanceTimersByTime(250));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ q: "acme" });
  });

  it("sets and removes other parameters, and clears them with the search", async () => {
    window.history.replaceState(null, "", "/things?client=a&status=all");
    const { result } = renderHook(() => useListFilters("x"));
    act(() => result.current.setParams({ sort: "name", client: null }));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ status: "all", sort: "name", q: "x" });
    await land();
    act(() => result.current.clearAll(["sort"]));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ status: "all" });
    expect(result.current.query).toBe("");
  });
});

describe("useListFilters and a navigation it did not make (CLK-409)", () => {
  it("rewrites a page past the end once the server says so, about the address it was asked for", () => {
    at("/things?page=99");
    const shown = { page: 3 };
    renderHook(() => useListFilters("", shown));
    expect(lastUrl().search).toBe("?page=3");
  });

  it("leaves Back and Forward alone while the old rows are still up, on this list and on another", () => {
    at("/things?q=x");
    const shown = { page: 1 };
    const { result, rerender } = renderHook(() => useListFilters("x", shown));
    history("/things?page=2");
    rerender();
    history("/others?page=3");
    rerender();
    expect(written()).toBe(0);
    expect(address()).toBe("/others?page=3");
    expect(result.current.query).toBe("");
  });

  it("does not act on an answer for an address already left", () => {
    at("/things?q=x");
    const { rerender } = renderHook(({ shown }) => useListFilters("x", shown), { initialProps: { shown: { page: 1 } } });
    drawn = new URL(window.location.href);
    at("/things?page=2");
    rerender({ shown: { page: 1 } });
    expect(written()).toBe(0);
  });

  it.each(["/things?page=2", "/others?page=3"])("drops a waiting search on Back or Forward to %s", (url) => {
    const { result } = renderHook(() => useListFilters(""));
    act(() => result.current.setQuery("acme"));
    history(url);
    act(() => vi.advanceTimersByTime(250));
    expect(written()).toBe(0);
    expect(address()).toBe(url);
  });

  it.each(["/things?page=2", "/others"])("drops a waiting search when a link goes to %s", (url) => {
    at("/things");
    const { result, rerender } = renderHook(() => useListFilters(""));
    act(() => result.current.setQuery("acme"));
    at(url);
    rerender();
    act(() => vi.advanceTimersByTime(250));
    expect(written()).toBe(0);
    expect(address()).toBe(url);
  });

  it("keeps what is being typed when its own earlier write lands", async () => {
    const { result, rerender } = renderHook(() => useListFilters(""));
    act(() => result.current.setQuery("ac"));
    act(() => vi.advanceTimersByTime(250));
    act(() => result.current.setQuery("acme"));
    await land();
    rerender();
    act(() => vi.advanceTimersByTime(250));
    expect(result.current.query).toBe("acme");
    expect(lastUrl().search).toBe("?q=acme");
  });
});
