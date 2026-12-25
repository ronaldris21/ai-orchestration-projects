// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useListFilters } from "./use-list-filters";

/**
 * A router whose navigation lands only when `land` is called: until then the transition is pending and
 * `window.location` still holds the old URL, as while the server renders.
 */
const router = { replace: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/things" }));

const landings: (() => void)[] = [];
const land = () =>
  act(async () => {
    landings.splice(0).forEach((done) => done());
  });

beforeEach(() => {
  vi.useFakeTimers();
  router.replace.mockReset();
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

describe("useListFilters", () => {
  it("keeps the first of two quick changes while the URL still shows neither (B08)", () => {
    // The first navigation is still on its way when the second is asked for.
    const { result } = renderHook(() => useListFilters(""));
    act(() => result.current.setStatus("archived"));
    act(() => result.current.setQuery("acme"));
    act(() => vi.advanceTimersByTime(250));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ status: "archived", q: "acme" });
  });

  it("goes back to the live URL once a navigation has landed, so Back leaves nothing behind", async () => {
    const { result } = renderHook(() => useListFilters(""));
    act(() => result.current.setStatus("archived"));
    await land();
    window.history.replaceState(null, "", "/things"); // Back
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
