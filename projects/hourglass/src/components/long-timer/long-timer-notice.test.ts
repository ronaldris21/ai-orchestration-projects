// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, Profiler, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTimerAction } from "@/app/(app)/tracker/actions";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { tellTimerTaken, TimerRunningProvider, useTimerRunning } from "@/components/tracker/timer-running";
import { FormatProvider } from "@/lib/format/provider";
import { DISMISSED_KEY } from "./dismissed";
import { LongTimerNotice } from "./long-timer-notice";

vi.mock("@/app/(app)/tracker/actions", () => ({ getTimerAction: vi.fn() }));

const NOW = "2026-03-09T12:00:00.000Z";
/** What the server answers `later` ms after NOW. */
const snapshot = (id: string, secondsAgo: number, later = 0): TimerSnapshot => ({
  running: { id, description: "Deep work", billable: false, startedAt: new Date(Date.parse(NOW) - secondsAgo * 1000).toISOString(), project: null, tags: [] },
  serverNow: new Date(Date.parse(NOW) + later).toISOString(),
});
const prefs = { timeZone: "America/Bogota", weekStart: "monday", dateFormat: "MM/DD/YYYY", timeFormat: "24h", durationFormat: "full" } as const;

/** Stands in for the timer bar, which says whether a timer runs. */
function Bar({ running }: { running: boolean }) {
  const { setRunning } = useTimerRunning();
  useEffect(() => setRunning(running), [running, setRunning]);
  return null;
}

let commits = 0;
const tree = (initial: TimerSnapshot, running: boolean) =>
  createElement(
    FormatProvider,
    { prefs },
    createElement(
      TimerRunningProvider,
      { initial: true },
      createElement(Bar, { running }),
      createElement(Profiler, { id: "notice", onRender: () => void commits++ }, createElement(LongTimerNotice, { initial })),
    ),
  );

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const status = () => screen.getByRole("status").textContent;
const details = () => screen.queryByTestId("long-timer-details")?.textContent ?? null;
const dismissButton = () => screen.getByRole("button", { name: "Dismiss" });
const SAYS = "Your timer has been running for more than 10 hours.";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
  // A read that never answers, unless a test says otherwise.
  vi.mocked(getTimerAction).mockReset().mockReturnValue(new Promise(() => {}));
  window.localStorage.clear();
  commits = 0;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("LongTimerNotice", () => {
  it("appears by itself at 10:00:00, without rendering before that or reading the server again", async () => {
    render(tree(snapshot("a", 10 * 3600 - 60), true));
    await pass(0);
    const mounted = commits;
    await pass(59_000);
    expect(status()).toBe("");
    expect(commits).toBe(mounted);

    await pass(1_000);
    expect(status()).toBe(SAYS);
    expect(details()).toBe("Running 10 h 0 min, since 21:01 yesterday. Stop it, or edit its start time.");
    const shown = commits;
    await pass(59_000);
    expect(commits).toBe(shown);
    await pass(1_000);
    expect(details()).toContain("Running 10 h 1 min");
    expect(getTimerAction).toHaveBeenCalledTimes(1); // the one on appearing
  });

  it("puts the empty status in the page before its text, so that it is announced", async () => {
    render(tree(snapshot("a", 11 * 3600), true));
    expect(status()).toBe("");
    await pass(0);
    expect(status()).toBe(SAYS);
  });

  it("takes no focus", async () => {
    render(tree(snapshot("a", 10 * 3600 - 1), true));
    await pass(2_000);
    expect(dismissButton()).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it("stays dismissed for that entry only, and keeps its id and nothing else", async () => {
    const view = render(tree(snapshot("a", 11 * 3600), true));
    await pass(0);
    fireEvent.click(dismissButton());
    expect(status()).toBe("");
    expect(Object.entries(window.localStorage)).toEqual([[DISMISSED_KEY, "a"]]);

    view.unmount();
    const again = render(tree(snapshot("a", 11 * 3600), true));
    await pass(0);
    expect(status()).toBe("");

    again.unmount();
    render(tree(snapshot("b", 11 * 3600), true));
    await pass(0);
    expect(status()).toBe(SAYS);
    fireEvent.click(dismissButton());
    expect(Object.entries(window.localStorage)).toEqual([[DISMISSED_KEY, "b"]]);
  });

  it("can still be dismissed for this page when the browser blocks storage", async () => {
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    render(tree(snapshot("blocked-entry", 11 * 3600), true));
    await pass(0);
    expect(status()).toBe(SAYS);
    fireEvent.click(dismissButton());
    expect(status()).toBe("");
  });

  it("goes when the timer stops, and reads the next timer when one starts", async () => {
    const initial = snapshot("a", 11 * 3600);
    const view = render(tree(initial, true));
    await pass(0);
    expect(status()).toBe(SAYS);
    view.rerender(tree(initial, false));
    await pass(0);
    expect(status()).toBe("");

    vi.mocked(getTimerAction).mockResolvedValue(snapshot("b", 1));
    view.rerender(tree(initial, true));
    expect(status()).toBe("");
    await pass(0);
    expect(status()).toBe("");
    expect(getTimerAction).toHaveBeenCalledTimes(2);
  });

  it("never brings back a stopped timer from a read that was still out when the next one started", async () => {
    const answers: ((snap: TimerSnapshot) => void)[] = [];
    vi.mocked(getTimerAction).mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const initial = snapshot("a", 11 * 3600);
    const view = render(tree(initial, true));
    await pass(0);
    view.rerender(tree(initial, false));
    view.rerender(tree(initial, true));
    await act(async () => answers[0]!(snapshot("a", 11 * 3600, 1000)));
    await pass(0);
    expect(status()).toBe("");
    await act(async () => answers[1]!(snapshot("b", 12 * 3600, 2000)));
    await pass(0);
    expect(status()).toBe(SAYS);
  });

  it("takes what the timer bar takes over, without reading the server", async () => {
    render(tree(snapshot("a", 11 * 3600), true));
    await pass(0);
    expect(status()).toBe(SAYS);
    await act(async () => void tellTimerTaken(snapshot("a", 3600)));
    expect(status()).toBe("");
    await act(async () => void tellTimerTaken(snapshot("b", 12 * 3600)));
    expect(status()).toBe(SAYS);
    expect(details()).toContain("Running 12 h 0 min");
    await act(async () => void tellTimerTaken({ running: null, serverNow: NOW }));
    expect(status()).toBe("");
    expect(getTimerAction).toHaveBeenCalledTimes(1); // the one on appearing
  });

  it("doesn't render again while the bar's polls say nothing new", async () => {
    render(tree(snapshot("a", 11 * 3600), true));
    await pass(0);
    const poll = async (at: number) => {
      await pass(5_000);
      await act(async () => void tellTimerTaken(snapshot("a", 11 * 3600, at)));
    };
    await poll(5_000); // React may render once more before it finds nothing changed
    const shown = commits;
    await poll(10_000);
    await poll(15_000);
    expect(commits).toBe(shown);
  });

  it("takes the page's first render only, as the timer bar does", async () => {
    const view = render(tree(snapshot("a", 11 * 3600), true));
    await pass(0);
    view.rerender(tree({ running: null, serverNow: NOW }, true));
    await pass(0);
    expect(status()).toBe(SAYS);
  });
});
