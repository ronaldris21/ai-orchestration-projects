// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeepSignedIn } from "./keep-signed-in";

const route = vi.hoisted(() => ({ pathname: "/tracker" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const fetching = vi.fn<typeof fetch>();
const layout = (renewInMs: number) => createElement(KeepSignedIn, { renewInMs });
const renewed = (renewInMs: number) => async () => Response.json({ renewInMs });
/** Time passes with nobody at the tab, then the person comes back to it. */
async function comeBackAfter(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  await act(async () => void window.dispatchEvent(new Event("focus")));
}
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetching);
  fetching.mockReset().mockImplementation(renewed(DAY));
  route.pathname = "/tracker";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("KeepSignedIn", () => {
  it("asks once when the page opens with a renewal due", async () => {
    render(layout(0));
    await settle();
    expect(fetching).toHaveBeenCalledExactlyOnceWith("/api/session/renew", expect.objectContaining({ method: "POST", redirect: "manual" }));
  });

  it("sends nothing before it is due: not on opening, on another page or on coming back", async () => {
    const view = render(layout(HOUR));
    route.pathname = "/reports";
    view.rerender(layout(HOUR));
    await comeBackAfter(HOUR - 1);
    expect(fetching).not.toHaveBeenCalled();
  });

  it("asks when the person comes back to a tab left open for days, then not again that day", async () => {
    render(layout(HOUR));
    await comeBackAfter(3 * DAY);
    expect(fetching).toHaveBeenCalledTimes(1);
    await comeBackAfter(DAY - MINUTE);
    expect(fetching).toHaveBeenCalledTimes(1);
    await comeBackAfter(MINUTE);
    expect(fetching).toHaveBeenCalledTimes(2);
  });

  it("asks on a new page once it is due", async () => {
    const view = render(layout(HOUR));
    await act(() => vi.advanceTimersByTimeAsync(HOUR));
    expect(fetching).not.toHaveBeenCalled();
    route.pathname = "/reports";
    view.rerender(layout(HOUR));
    await settle();
    expect(fetching).toHaveBeenCalledTimes(1);
  });

  it("does not ask from a tab that is going to the background", async () => {
    render(layout(HOUR));
    await act(() => vi.advanceTimersByTimeAsync(HOUR));
    const shown = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(fetching).not.toHaveBeenCalled();
    shown.mockReturnValue("visible");
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(fetching).toHaveBeenCalledTimes(1);
    shown.mockRestore();
  });

  it("has one request on its way at a time", async () => {
    fetching.mockImplementation(() => new Promise(() => {}));
    render(layout(0));
    await comeBackAfter(0);
    await comeBackAfter(1_000);
    expect(fetching).toHaveBeenCalledTimes(1);
  });

  it("never makes a loop of an answer that says due now: it waits an hour", async () => {
    fetching.mockImplementation(renewed(0));
    render(layout(0));
    await settle();
    await comeBackAfter(HOUR - 1);
    expect(fetching).toHaveBeenCalledTimes(1);
    await comeBackAfter(1);
    expect(fetching).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a server error", async () => new Response("", { status: 503 })],
    ["an answer that isn't ours", async () => new Response("<html>")],
  ])("waits five minutes after %s, also when the layout renders again", async (_what, answer) => {
    fetching.mockImplementation(answer);
    const view = render(layout(1));
    await comeBackAfter(1);
    view.rerender(layout(0));
    await comeBackAfter(5 * MINUTE - 1);
    expect(fetching).toHaveBeenCalledTimes(1);
    await comeBackAfter(1);
    expect(fetching).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["401", async () => Response.json({}, { status: 401 })],
    ["403", async () => Response.json({}, { status: 403 })],
    ["the way to the login page", async () => Object.defineProperties(new Response(), { type: { value: "opaqueredirect" }, ok: { value: false }, status: { value: 0 } })],
  ])("stops after %s", async (_what, answer) => {
    fetching.mockImplementation(answer);
    const view = render(layout(0));
    await comeBackAfter(3 * DAY);
    view.rerender(layout(1));
    await comeBackAfter(DAY);
    expect(fetching).toHaveBeenCalledTimes(1);
  });
});
