// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTimerAction, stopTimerAction } from "@/app/(app)/tracker/actions";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { FormatProvider } from "@/lib/format/provider";
import { type StopIntent, stopIntent } from "@/lib/stop-intent";
import { HeaderTimer } from "./header-timer";

const route = vi.hoisted(() => ({ pathname: "/tags", refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname, useRouter: () => ({ refresh: route.refresh }) }));
vi.mock("@/app/(app)/tracker/actions", () => ({ getTimerAction: vi.fn(), stopTimerAction: vi.fn() }));

const NOW = "2026-03-09T12:00:00.000Z";
const running = (id: string, description: string): TimerSnapshot => ({
  running: { id, description, billable: false, startedAt: "2026-03-09T11:00:00.000Z", project: null, tags: [] },
  serverNow: NOW,
});
const IDLE: TimerSnapshot = { running: null, serverNow: NOW };
const prefs = { timeZone: "UTC", weekStart: "monday", dateFormat: "yyyy-mm-dd", timeFormat: "24h", durationFormat: "h:mm:ss" } as never;

const header = (initial: TimerSnapshot | null, stopping?: StopIntent) => createElement(FormatProvider, { prefs }, createElement(HeaderTimer, { initial, stopping }));
const stopButton = () => screen.getByRole("button", { name: "Stop timer" });
const looksPending = () => stopButton().getAttribute("aria-busy") === "true";
const keptStop = () => document.cookie.split("; ").find((c) => c.startsWith("hourglass-stopping=")) ?? null;
const fire = (event: string) => act(async () => void window.dispatchEvent(new Event(event)));

/** Presses Stop with the server out of reach: neither the stop nor the read after it gets an answer. */
async function stopUnanswered(initial = running("a", "Deep work")) {
  vi.mocked(stopTimerAction).mockRejectedValue(new TypeError("Failed to fetch"));
  vi.mocked(getTimerAction).mockRejectedValue(new TypeError("Failed to fetch"));
  const view = render(header(initial));
  fireEvent.click(stopButton());
  await settle();
  return view;
}
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
const chip = () => screen.queryByTestId("header-timer");

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
  vi.mocked(getTimerAction).mockReset();
  vi.mocked(stopTimerAction).mockReset();
  route.refresh.mockReset();
  stopIntent.clear();
  route.pathname = "/tags";
  document.head.innerHTML = "<title>Tags · Hourglass</title>";
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("HeaderTimer", () => {
  it("ticks on the client: a minute passes without a read", async () => {
    render(header(running("a", "Deep work")));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByTestId("header-timer-elapsed").textContent).toBe("1:01:00");
    expect(document.title).toBe("▶ 1:01:00 · Deep work");
    expect(getTimerAction).not.toHaveBeenCalled();
  });

  it("renders nothing and leaves the title alone without a timer", async () => {
    const view = render(header(IDLE));
    await settle();
    expect(view.container.innerHTML).toBe("");
    expect(document.title).toBe("Tags · Hourglass");
    expect(getTimerAction).not.toHaveBeenCalled();
  });

  it("leaves the tracker to the timer bar, and reads again when the user leaves it", async () => {
    route.pathname = "/tracker";
    const layoutRead = running("a", "Old");
    const view = render(header(layoutRead));
    await settle();
    expect(chip()).toBeNull();
    expect(document.title).toBe("Tags · Hourglass");

    vi.mocked(getTimerAction).mockResolvedValue(running("b", "New"));
    route.pathname = "/tags";
    view.rerender(header(layoutRead));
    expect(chip()).toBeNull();
    await settle();
    expect(chip()!.textContent).toContain("New");
    expect(getTimerAction).toHaveBeenCalledTimes(1);
  });

  it("reads when the layout could not, and when the tab regains focus", async () => {
    vi.mocked(getTimerAction).mockResolvedValueOnce(running("a", "Deep work")).mockResolvedValueOnce(IDLE);
    render(header(null));
    await settle();
    expect(chip()!.textContent).toContain("Deep work");

    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(chip()).toBeNull();
    expect(document.title).toBe("Tags · Hourglass");
  });

  it("takes a newer render of the layout over what it shows", async () => {
    const view = render(header(running("a", "Deep work")));
    view.rerender(header(IDLE));
    expect(chip()).toBeNull();
  });

  it("says when a stop saved nothing", async () => {
    vi.mocked(stopTimerAction).mockResolvedValue({ ok: true, value: { durationSeconds: null, discarded: true } });
    render(header(running("a", "Deep work")));
    fireEvent.click(screen.getByRole("button", { name: "Stop timer" }));
    await settle();
    expect(screen.getByRole("status").textContent).toContain("nothing was saved");
    expect(chip()).toBeNull();
    expect(route.refresh).toHaveBeenCalled();
  });

  it("keeps the page's title through a navigation, even one with doubled spaces in the description", async () => {
    render(header(running("a", "Deep   work\nnotes")));
    await settle();
    await act(async () => void (document.querySelector("title")!.textContent = "Clients · Hourglass"));
    expect(document.title).toBe("▶ 1:00:00 · Deep work notes");
    vi.mocked(getTimerAction).mockResolvedValue(IDLE);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(document.title).toBe("Clients · Hourglass");
  });

  it("shows a Stop with no answer as pending, and keeps it", async () => {
    await stopUnanswered();
    expect(looksPending()).toBe(true);
    expect(keptStop()).toContain("=a.");
    expect(screen.getByRole("alert").textContent).toContain("still pending");
  });

  it.each(["focus", "online"])("drops a kept Stop once a read on %s shows the timer running", async (event) => {
    await stopUnanswered();
    vi.mocked(getTimerAction).mockResolvedValue(running("a", "Deep work"));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    await fire(event);
    expect(keptStop()).toBeNull();
    expect(looksPending()).toBe(false);
    expect(screen.getByRole("alert").textContent).toContain("still running");
  });

  it("drops a kept Stop once a render of the layout shows the timer running", async () => {
    const view = await stopUnanswered();
    view.rerender(header(running("a", "Deep work")));
    await settle();
    expect(keptStop()).toBeNull();
    expect(looksPending()).toBe(false);
  });

  it("drops a kept Stop and refreshes the page once a read shows the timer gone", async () => {
    await stopUnanswered();
    vi.mocked(getTimerAction).mockResolvedValue(IDLE);
    await fire("focus");
    expect(keptStop()).toBeNull();
    expect(chip()).toBeNull();
    expect(route.refresh).toHaveBeenCalled();
  });

  it("leaves a kept Stop to the timer bar on the tracker", async () => {
    const layoutRead = running("a", "Deep work");
    const view = await stopUnanswered(layoutRead);
    route.pathname = "/tracker";
    view.rerender(header(layoutRead));
    await fire("focus");
    expect(keptStop()).toContain("=a.");

    vi.mocked(getTimerAction).mockResolvedValue(running("b", "Next"));
    route.pathname = "/tags";
    view.rerender(header(layoutRead));
    await settle();
    expect(looksPending()).toBe(false);
    expect(keptStop()).toContain("=a.");
  });

  it("shows a Stop sent again after a reload as pending until it is answered", async () => {
    let answer!: (r: Awaited<ReturnType<typeof stopTimerAction>>) => void;
    vi.mocked(stopTimerAction).mockReturnValue(new Promise((r) => (answer = r)));
    render(header(running("a", "Deep work"), { id: "a", clickedAt: Date.parse(NOW) - 2_000 }));
    await settle();
    expect(looksPending()).toBe(true);
    expect(stopTimerAction).toHaveBeenCalledWith("a", 2_000);
    await act(async () => answer({ ok: true, value: { durationSeconds: 3598, discarded: false } }));
    expect(chip()).toBeNull();
  });
});
