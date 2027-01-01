// @vitest-environment jsdom
// The bar after the server refuses a change over the workspace of the page (CLK-378): it shows again what is true.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { findMyTimerAction, getTimerAction, startTimerAction, updateTimerAction, updateTimerStartAction } from "@/app/(app)/tracker/actions";
import type { RunningTimer, TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { FormatProvider } from "@/lib/format/provider";
import type { StopIntent } from "@/lib/stop-intent";
import type { ProjectRef, TagRef } from "./picker-types";
import { sendStop } from "./send-stop";
import { TIMER_TAKEN } from "./timer-running";
import { TimerBar } from "./timer-bar";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => router }));
vi.mock("@/app/(app)/tracker/actions", () => ({ findMyTimerAction: vi.fn(), getTimerAction: vi.fn(), startTimerAction: vi.fn(), updateTimerAction: vi.fn(), updateTimerStartAction: vi.fn() }));
vi.mock("./send-stop", async (original) => ({ ...(await original<typeof import("./send-stop")>()), sendStop: vi.fn() }));

const SITE: ProjectRef = { id: "p1", name: "Site", color: "#0d9488", clientName: null } as never;
const APP: ProjectRef = { id: "p2", name: "App", color: "#0d9488", clientName: null } as never;
const DESIGN: TagRef = { id: "t1", name: "Design" };
const URGENT: TagRef = { id: "t2", name: "Urgent" };
type Pickers = { project: ProjectRef | null; tags: TagRef[]; onProject: (p: ProjectRef) => void; onTags: (t: TagRef[]) => void };
vi.mock("./bar-pickers", () => ({
  BarPickers: ({ project, tags, onProject, onTags }: Pickers) => {
    const toggle = (tag: TagRef) => () => onTags(tags.some((t) => t.id === tag.id) ? tags.filter((t) => t.id !== tag.id) : [...tags, tag]);
    return createElement(
      "div",
      null,
      createElement("button", { onClick: () => onProject(APP) }, `Project: ${project?.name ?? "none"}`),
      createElement("button", { onClick: toggle(DESIGN) }, "Toggle Design"),
      createElement("button", { onClick: toggle(URGENT) }, "Toggle Urgent"),
    );
  },
}));

const NOW = "2026-03-09T12:00:00.000Z";
const timer = (over: Partial<RunningTimer> = {}): RunningTimer => ({ id: "a", description: "Deep work", billable: false, startedAt: "2026-03-09T11:00:00.000Z", project: SITE, tags: [], ...over });
const snapshot = (running: RunningTimer | null): TimerSnapshot => ({ running, serverNow: NOW });
const IDLE = snapshot(null);
const refusal = () => Object.assign(new Error("hidden"), { digest: "WORKSPACE_CHANGED" });
const prefs = { timeZone: "UTC", weekStart: "monday", dateFormat: "yyyy-mm-dd", timeFormat: "24h", durationFormat: "h:mm:ss" } as never;

const bar = (initial: TimerSnapshot, stopping?: StopIntent) => createElement(FormatProvider, { prefs }, createElement(TimerBar, { initial, stopping, timeZone: "UTC", userId: "u" }));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await pass(0);
};
const state = () => screen.getByTestId("timer-bar").dataset.state;
const description = () => screen.getByLabelText<HTMLInputElement>("Description");
const type = (text: string) => fireEvent.change(description(), { target: { value: text } });
const project = () => screen.getByRole("button", { name: /^Project:/ }).textContent;
const billable = () => screen.getByRole("button", { name: /billable/i }).getAttribute("aria-pressed");
const said = () => screen.queryByRole("alert")?.textContent ?? null;
const REPLACES_IT = "Your previous timer is still running. Start replaces it.";
const REFUSED = /^That didn't go through: this page shows/;
const IN_ACME = "Your timer is still running in Acme. Switch to Acme to stop it.";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
  // As from a page of another workspace: every action of the timer is refused, unless a test says otherwise.
  for (const action of [getTimerAction, startTimerAction, updateTimerAction, updateTimerStartAction]) (action as Mock).mockReset().mockImplementation(() => Promise.reject(refusal()));
  vi.mocked(sendStop).mockReset().mockRejectedValue(refusal());
  vi.mocked(findMyTimerAction).mockReset().mockResolvedValue({ id: "a", workspaceName: "Acme", here: false });
  router.refresh.mockReset();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} }); // the bar measures itself; jsdom has no layout
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a refused Stop", () => {
  it("shows the timer again and says where it runs, until that is closed", async () => {
    render(bar(snapshot(timer())));
    await press("Stop");
    expect(state()).toBe("idle");
    await pass(1_000);
    expect(state()).toBe("running");
    expect(description().value).toBe("Deep work");
    expect(said()).toBe(IN_ACME);

    await pass(60_000); // two reads, all refused
    expect(state()).toBe("running");
    expect(said()).toBe(IN_ACME);
    expect(router.refresh).not.toHaveBeenCalled();
    await press("Dismiss");
    expect(said()).toBeNull();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });

  it("leaves the bar empty when the timer has ended", async () => {
    vi.mocked(findMyTimerAction).mockResolvedValue(null);
    render(bar(snapshot(timer())));
    await press("Stop");
    expect(state()).toBe("idle");
    expect(said()).toBe("This timer was already stopped, maybe in another tab.");
  });

  it("keeps a description that was not saved yet, for the next Stop to carry", async () => {
    render(bar(snapshot(timer())));
    type("Deep work, part 2");
    await press("Stop");
    await pass(1_000);
    expect(description().value).toBe("Deep work, part 2");
    vi.mocked(sendStop).mockResolvedValue({ ok: true, value: { durationSeconds: 3600, discarded: false } });
    await press("Stop");
    expect(sendStop).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }), expect.anything(), "Deep work, part 2");
    expect(said()).toBeNull();
  });

  it("does not take away what was typed since, or say that there was no answer", async () => {
    render(bar(snapshot(timer())));
    await press("Stop");
    type("Next thing");
    await pass(1_000);
    expect(state()).toBe("idle");
    expect(description().value).toBe("Next thing");
    expect(said()).toBe(IN_ACME);
    expect(screen.queryByTestId("timer-still-running")).toBeNull();
  });

  it("says that the timer runs once a read finds it here, over the draft, and Start replaces it", async () => {
    render(bar(snapshot(timer())));
    await press("Stop");
    type("Next thing");
    await pass(1_000);
    vi.mocked(getTimerAction).mockResolvedValue(snapshot(timer())); // back in Acme, through the other tab
    await pass(30_000);
    expect(description().value).toBe("Next thing");
    expect(said()).toBe(REPLACES_IT); // the only one: a second would throw

    await press("Start");
    expect(startTimerAction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ description: "Next thing" }), null, expect.objectContaining({ id: "a" }));
  });

  it("says that the timer runs also when the message was closed before the read", async () => {
    render(bar(snapshot(timer())));
    await press("Stop");
    type("Next thing");
    await pass(1_000);
    await press("Dismiss");
    vi.mocked(getTimerAction).mockResolvedValue(snapshot(timer()));
    await pass(30_000);
    expect(said()).toBe(REPLACES_IT);
  });

  it("never says to press Stop again over a draft, where there is no Stop", async () => {
    vi.mocked(findMyTimerAction).mockResolvedValue({ id: "a", workspaceName: "Acme", here: true });
    render(bar(snapshot(timer())));
    await press("Stop");
    type("Next thing");
    await pass(1_000);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(said()).toBe(REPLACES_IT); // the only one: a second would throw
  });

  it("does not call it unanswered when the refusal came during a Start that was refused too", async () => {
    const refuse: (() => void)[] = [];
    const held = () => new Promise<never>((_, reject) => void refuse.push(() => reject(refusal())));
    vi.mocked(sendStop).mockImplementation(held);
    vi.mocked(startTimerAction).mockImplementation(held);
    render(bar(snapshot(timer()), { id: "a", clickedAt: Date.parse(NOW) - 2_000 })); // reloaded with that Stop on its way
    await pass(0);
    type("Next thing");
    await press("Start");
    expect(refuse).toHaveLength(2);
    refuse[0]!();
    await pass(1_000);
    refuse[1]!();
    await pass(0);
    expect(description().value).toBe("Next thing");
    vi.mocked(getTimerAction).mockResolvedValue(snapshot(timer()));
    await pass(30_000);
    expect(screen.getByTestId("timer-still-running").textContent).toBe(REPLACES_IT);
  });

  it("takes the message away once a read finds the timer here", async () => {
    render(bar(snapshot(timer())));
    await press("Stop");
    await pass(1_000);
    expect(said()).toBe(IN_ACME);
    vi.mocked(getTimerAction).mockResolvedValue(snapshot(timer()));
    await pass(30_000);
    expect(said()).toBeNull();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });

  it("shows the saved project and billable mark when edits on their way were refused too", async () => {
    let refuse = () => {};
    const answer = new Promise<never>((_, reject) => (refuse = () => reject(refusal())));
    vi.mocked(updateTimerAction).mockReturnValue(answer);
    render(bar(snapshot(timer())));
    await press(/^Project:/);
    await press(/billable/i);
    await press("Stop");
    refuse();
    await pass(1_000);
    expect(state()).toBe("running");
    expect(project()).toBe("Project: Site");
    expect(billable()).toBe("false");
  });

  it("says so again after a shorter message has gone", async () => {
    render(bar(snapshot(timer())));
    await press("Stop");
    await pass(1_000);
    await press(/^Project:/);
    expect(said()).toMatch(REFUSED);
    await pass(5_000);
    expect(said()).toBe(IN_ACME);
  });
});

describe("a refused edit of the running timer", () => {
  it("puts the project and the billable mark back without a read, also after quick presses", async () => {
    render(bar(snapshot(timer())));
    await press(/^Project:/);
    expect(project()).toBe("Project: Site");
    fireEvent.click(screen.getByRole("button", { name: /billable/i }));
    fireEvent.click(screen.getByRole("button", { name: /billable/i }));
    await pass(0);
    expect(billable()).toBe("false");
    expect(said()).toMatch(REFUSED);
    expect(getTimerAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("goes back to the last change that was saved, not to the one before it", async () => {
    render(bar(snapshot(timer())));
    vi.mocked(updateTimerAction).mockResolvedValueOnce({ ok: true, value: timer({ project: APP }) });
    await press(/^Project:/);
    await press(/billable/i);
    expect(project()).toBe("Project: App");
    expect(billable()).toBe("false");
  });

  it("keeps a typed description and sends it again when the field is left", async () => {
    render(bar(snapshot(timer())));
    type("Deep work, part 2");
    await pass(800);
    expect(said()).toMatch(REFUSED);
    expect(description().value).toBe("Deep work, part 2");
    vi.mocked(updateTimerAction).mockResolvedValue({ ok: true, value: timer({ description: "Deep work, part 2" }) });
    fireEvent.blur(description());
    await pass(0);
    expect(updateTimerAction).toHaveBeenCalledTimes(2);
    expect(updateTimerAction).toHaveBeenLastCalledWith("a", { description: "Deep work, part 2" });
  });
});

describe("a read whose answer comes while an edit is on its way (CLK-479)", () => {
  function pending<T>() {
    let answer!: (value: T) => void;
    return { promise: new Promise<T>((resolve) => (answer = resolve)), answer: (value: T) => answer(value) };
  }

  it("is sent again when the edit is answered, and not before or at the next poll", async () => {
    const read = pending<TimerSnapshot>();
    const edits = [pending<{ ok: true; value: RunningTimer }>(), pending<{ ok: true; value: RunningTimer }>()];
    const now = timer({ description: "Typed", startedAt: "2026-03-09T01:00:00.000Z" });
    vi.mocked(getTimerAction).mockReturnValueOnce(read.promise).mockResolvedValue(snapshot(now));
    vi.mocked(updateTimerAction).mockReturnValueOnce(edits[0]!.promise).mockReturnValueOnce(edits[1]!.promise);
    const taken = vi.fn();
    window.addEventListener(TIMER_TAKEN, taken);
    render(bar(snapshot(timer())));

    fireEvent.focus(window);
    type("Typed");
    fireEvent.blur(description());
    await press(/^Project:/);
    read.answer(snapshot(timer()));
    await pass(0);
    edits[0]!.answer({ ok: true, value: now });
    await pass(0);
    expect(getTimerAction).toHaveBeenCalledOnce();
    expect(taken).not.toHaveBeenCalled();

    edits[1]!.answer({ ok: true, value: now });
    await pass(0);
    expect(getTimerAction).toHaveBeenCalledTimes(2);
    expect(taken).toHaveBeenCalledOnce();
    expect(screen.getByTestId("timer-elapsed").textContent).toBe("11:00:00");
    window.removeEventListener(TIMER_TAKEN, taken);
  });
});

it("a refused Start keeps the draft and reads nothing", async () => {
  render(bar(IDLE));
  type("Next thing");
  await press(/^Project:/);
  await press(/billable/i);
  await press("Start");
  expect(state()).toBe("idle");
  expect(description().value).toBe("Next thing");
  expect(project()).toBe("Project: App");
  expect(billable()).toBe("true");
  expect(said()).toMatch(REFUSED);
  expect(getTimerAction).not.toHaveBeenCalled();
});

it("a refused read, by the clock or on focus, changes nothing and says nothing", async () => {
  render(bar(snapshot(timer())));
  await pass(30_000);
  await act(async () => void window.dispatchEvent(new Event("focus")));
  expect(getTimerAction).toHaveBeenCalledTimes(2);
  expect(state()).toBe("running");
  expect(said()).toBeNull();
  expect(router.refresh).not.toHaveBeenCalled();
});

describe("the bar's read on a clock (CLK-75)", () => {
  beforeEach(() => void vi.mocked(getTimerAction).mockResolvedValue(snapshot(timer())));
  afterEach(() => void vi.restoreAllMocks());

  it("comes twice a minute while the page is in view", async () => {
    render(bar(snapshot(timer())));
    await pass(60_000);
    expect(getTimerAction).toHaveBeenCalledTimes(2);
  });

  it("does not come while the page is hidden, and the page reads at once when it is in view again", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    render(bar(snapshot(timer())));
    await pass(60_000);
    expect(getTimerAction).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(getTimerAction).toHaveBeenCalledOnce();
  });

  it("is not waited for when the bar appears with a page it had before, which is one the router kept for Back", async () => {
    const page = snapshot(timer());
    render(bar(page));
    await pass(0);
    expect(getTimerAction).not.toHaveBeenCalled(); // a new page is from the server just now
    cleanup();
    render(bar(page));
    await pass(0);
    expect(getTimerAction).toHaveBeenCalledOnce();
  });

  it("is not waited for either when that page came to a bar already there, as after a refresh", async () => {
    const refreshed = snapshot(timer({ description: "Refreshed" }));
    const { rerender } = render(bar(snapshot(timer())));
    rerender(bar(refreshed));
    await pass(0);
    expect(getTimerAction).not.toHaveBeenCalled();
    cleanup();
    render(bar(refreshed));
    await pass(0);
    expect(getTimerAction).toHaveBeenCalledOnce();
  });

  it("is not waited for on focus", async () => {
    render(bar(snapshot(timer())));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(getTimerAction).toHaveBeenCalledOnce();
  });
});

describe("tags changed while Start is on its way (CLK-433)", () => {
  it("are sent as what was added and removed, so that a tag added elsewhere meanwhile stays", async () => {
    let answer!: (r: Awaited<ReturnType<typeof startTimerAction>>) => void;
    vi.mocked(startTimerAction).mockReset().mockReturnValue(new Promise((resolve) => (answer = resolve)));
    vi.mocked(updateTimerAction).mockReset().mockResolvedValue({ ok: true, value: timer({ tags: [URGENT] }) });
    render(bar(snapshot(null))); // its own render: IDLE was shown by an earlier test
    await press("Toggle Design");
    await press("Start");
    await press("Toggle Design");
    await press("Toggle Urgent");

    await act(async () => answer({ ok: true, value: snapshot(timer({ description: "", project: null, tags: [DESIGN] })) }));

    expect(updateTimerAction).toHaveBeenCalledExactlyOnceWith("a", { projectId: null, tags: { add: ["t2"], remove: ["t1"] }, billable: false });
  });
});
