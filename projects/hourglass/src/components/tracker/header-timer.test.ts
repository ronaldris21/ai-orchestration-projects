// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTimerAction } from "@/app/(app)/tracker/actions";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { FormatProvider } from "@/lib/format/provider";
import { type StopIntent, stopIntent } from "@/lib/stop-intent";
import { HeaderTimer } from "./header-timer";
import { NO_ANSWER, sendStop, type StopAnswer } from "./send-stop";

const route = vi.hoisted(() => ({ pathname: "/tags", refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname, useRouter: () => ({ refresh: route.refresh }) }));
vi.mock("@/app/(app)/tracker/actions", () => ({ getTimerAction: vi.fn() }));
vi.mock("./send-stop", async (original) => ({ ...(await original<typeof import("./send-stop")>()), sendStop: vi.fn() }));

const NOW = "2026-03-09T12:00:00.000Z";
const running = (id: string, description: string): TimerSnapshot => ({
  running: { id, description, billable: false, startedAt: "2026-03-09T11:00:00.000Z", project: null, tags: [] },
  serverNow: NOW,
});
const IDLE: TimerSnapshot = { running: null, serverNow: NOW };
const prefs = { timeZone: "UTC", weekStart: "monday", dateFormat: "yyyy-mm-dd", timeFormat: "24h", durationFormat: "h:mm:ss" } as never;

const header = (initial: TimerSnapshot | null, stopping?: StopIntent) => createElement(FormatProvider, { prefs }, createElement(HeaderTimer, { initial, stopping }));
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
const chip = () => screen.queryByTestId("header-timer");
const stopButton = () => screen.getByRole("button", { name: "Stop timer" });
const looksPending = () => stopButton().getAttribute("aria-busy") === "true";
const keptStop = () => document.cookie.split("; ").find((c) => c.startsWith("hourglass-stopping=")) ?? null;

/** Presses Stop with the server out of reach: neither the stop nor the read after it gets an answer. */
async function stopUnanswered() {
  vi.mocked(sendStop).mockResolvedValue(NO_ANSWER);
  vi.mocked(getTimerAction).mockRejectedValue(new TypeError("Failed to fetch"));
  render(header(running("a", "Deep work")));
  fireEvent.click(stopButton());
  await settle();
}
const aMoment = () => act(() => vi.advanceTimersByTimeAsync(1_000));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
  vi.mocked(getTimerAction).mockReset();
  vi.mocked(sendStop).mockReset();
  route.refresh.mockReset();
  document.cookie = "hourglass-stopping=; Path=/; Max-Age=0";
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
    vi.mocked(sendStop).mockResolvedValue({ ok: true, value: { durationSeconds: null, discarded: true } });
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

  it("keeps the cookie for a moment after a send fails: the page may be on its way out, and the next one needs it", async () => {
    await stopUnanswered();
    await act(() => vi.advanceTimersByTimeAsync(900));
    expect(keptStop()).toContain("=a.");
    expect(looksPending()).toBe(true);
  });

  it("then forgets the press, says the timer still runs, and frees Stop", async () => {
    await stopUnanswered();
    await aMoment();
    expect(keptStop()).toBeNull();
    expect(looksPending()).toBe(false);
    expect(screen.getByRole("alert").textContent).toContain("your timer may still be running");

    fireEvent.click(stopButton());
    await settle();
    expect(sendStop).toHaveBeenCalledTimes(2);
    expect(sendStop).toHaveBeenLastCalledWith({ id: "a", clickedAt: Date.parse(NOW) + 1_000 }, expect.anything());
  });

  it("leaves the cookie of another tab's newer Stop alone when its own gets through", async () => {
    let answer!: (r: StopAnswer) => void;
    vi.mocked(sendStop).mockReturnValue(new Promise((r) => (answer = r)));
    render(header(running("a", "Deep work")));
    fireEvent.click(stopButton());
    stopIntent.set({ id: "a", clickedAt: Date.parse(NOW) + 500 });
    await act(async () => answer({ ok: true, value: { durationSeconds: 3600, discarded: false } }));
    expect(chip()).toBeNull();
    expect(keptStop()).toContain(`=a.${Date.parse(NOW) + 500}`);
  });

  it("leaves the cookie of another tab's Stop alone", async () => {
    await stopUnanswered();
    stopIntent.set({ id: "a", clickedAt: Date.parse(NOW) + 500 });
    await aMoment();
    expect(keptStop()).toContain(`=a.${Date.parse(NOW) + 500}`);
  });

  it("says nothing of a running timer when only the answer to the Stop was lost", async () => {
    vi.mocked(sendStop).mockResolvedValue(NO_ANSWER);
    vi.mocked(getTimerAction).mockResolvedValue(IDLE);
    render(header(running("a", "Deep work")));
    fireEvent.click(stopButton());
    await aMoment();
    expect(chip()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(route.refresh).toHaveBeenCalled();
  });

  it("shows a Stop sent again after a reload as pending, with its cookie, until it is answered", async () => {
    let answer!: (r: StopAnswer) => void;
    vi.mocked(sendStop).mockReturnValue(new Promise((r) => (answer = r)));
    render(header(running("a", "Deep work"), { id: "a", clickedAt: Date.parse(NOW) - 2_000 }));
    await settle();
    expect(looksPending()).toBe(true);
    expect(keptStop()).toContain(`=a.${Date.parse(NOW) - 2_000}`);
    expect(sendStop).toHaveBeenCalledWith({ id: "a", clickedAt: Date.parse(NOW) - 2_000 }, expect.anything());
    await act(async () => answer({ ok: true, value: { durationSeconds: 3598, discarded: false } }));
    expect(chip()).toBeNull();
    expect(keptStop()).toBeNull();
  });
});
