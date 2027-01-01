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
import { NO_ANSWER, sendStop } from "./send-stop";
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

  it("keeps a description that was not saved yet, for the next Stop to save", async () => {
    render(bar(snapshot(timer())));
    type("Deep work, part 2");
    await press("Stop");
    await pass(1_000);
    expect(description().value).toBe("Deep work, part 2");
    vi.mocked(updateTimerAction).mockResolvedValue({ ok: true, value: timer({ description: "Deep work, part 2" }) });
    vi.mocked(sendStop).mockResolvedValue({ ok: true, value: { durationSeconds: 3600, discarded: false } });
    await press("Stop");
    await pass(0);
    // The text failed to save, so it goes ahead of the Stop as a save, which checks what it writes over (CLK-483).
    expect(updateTimerAction).toHaveBeenLastCalledWith("a", { description: "Deep work, part 2", over: ["Deep work", "Deep work, part 2"] });
    expect(sendStop).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }), expect.anything(), undefined);
    expect(screen.queryByTestId("timer-description-dropped")).toBeNull();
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
    expect(updateTimerAction).toHaveBeenLastCalledWith("a", { description: "Deep work, part 2", over: ["Deep work", "Deep work, part 2"] });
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

describe("a description whose save failed (CLK-483)", () => {
  const TYPED = "Deep work, part 2";
  const lost = () => Promise.reject(new TypeError("Failed to fetch"));
  const saved = (text: string) => ({ ok: true as const, value: timer({ description: text }) });
  const note = () => screen.queryByTestId("timer-description-unsaved")?.textContent ?? null;
  const dropped = () => screen.queryByTestId("timer-description-dropped")?.textContent ?? null;
  /**
   * The server's side of a description: a save is refused over one that it may not write over, and one tab's actions run
   * one after the other. A read takes a moment. `it.wait` holds the next actions back.
   */
  function server(text = "Deep work") {
    const it = { text, wait: Promise.resolve() as Promise<unknown> };
    vi.mocked(updateTimerAction).mockImplementation((_, patch) => {
      const { description: next, over } = patch as { description: string; over?: string[] };
      const answer = it.wait.then(() => {
        if (over && it.text !== next && !over.includes(it.text)) return { ok: false as const, code: "conflict" as const, error: "The description changed elsewhere.", description: it.text };
        it.text = next;
        return saved(next);
      });
      it.wait = answer;
      return answer;
    });
    vi.mocked(getTimerAction).mockImplementation(async () => {
      const found = snapshot(timer({ description: it.text }));
      await new Promise((done) => setTimeout(done, 100));
      return found;
    });
    return it;
  }
  /** What a save names after `cut`: what the edit began from, and the text already sent. */
  const again = (description: string) => ({ description, over: ["Deep work", TYPED] });
  /** The bar after `TYPED` was sent with the connection cut. */
  async function cut() {
    vi.mocked(getTimerAction).mockImplementation(lost);
    vi.mocked(updateTimerAction).mockImplementation(lost);
    render(bar(snapshot(timer())));
    type(TYPED);
    await pass(800);
    expect(updateTimerAction).toHaveBeenCalledOnce();
    vi.mocked(updateTimerAction).mockClear();
  }

  it("stays in the field, is said to be unsaved, and is saved once a read gets through", async () => {
    await cut();
    await pass(30_000);
    expect(description().value).toBe(TYPED);
    expect(note()).toMatch(/isn't saved/);
    expect(updateTimerAction).not.toHaveBeenCalled();

    server();
    await pass(30_000);
    expect(description().value).toBe(TYPED);
    expect(updateTimerAction).toHaveBeenCalledExactlyOnceWith("a", again(TYPED));
    expect(note()).toBeNull();
  });

  it("is kept over the read that follows at once when only the write was lost", async () => {
    vi.mocked(getTimerAction).mockResolvedValue(snapshot(timer()));
    vi.mocked(updateTimerAction).mockImplementation(lost);
    render(bar(snapshot(timer())));
    type(TYPED);
    await pass(800);
    await pass(0);
    expect(description().value).toBe(TYPED);
    expect(note()).toMatch(/isn't saved/);
  });

  it("is sent as soon as the browser says it is online again", async () => {
    await cut();
    server();
    await act(async () => void window.dispatchEvent(new Event("online")));
    await pass(100);
    expect(updateTimerAction).toHaveBeenCalledExactlyOnceWith("a", again(TYPED));
  });

  it("is saved by the next edit", async () => {
    await cut();
    server();
    type(`${TYPED}, done`);
    await pass(800);
    expect(updateTimerAction).toHaveBeenCalledExactlyOnceWith("a", again(`${TYPED}, done`));
    expect(note()).toBeNull();
  });

  it("is not written again when the save had arrived and only its answer was lost", async () => {
    await cut();
    server(TYPED);
    await pass(30_000);
    expect(updateTimerAction).not.toHaveBeenCalled();
    expect(note()).toBeNull();
  });

  it("is not written over one changed elsewhere until the person says so", async () => {
    await cut();
    const at = server("Theirs");
    await pass(30_000);
    fireEvent.blur(description());
    await pass(0);
    expect(updateTimerAction).toHaveBeenCalledExactlyOnceWith("a", again(TYPED)); // refused, and not sent again
    expect(at.text).toBe("Theirs");
    expect(description().value).toBe(TYPED);
    expect(note()).toContain("Theirs");

    fireEvent.keyDown(description(), { key: "Enter" });
    await pass(0);
    expect(at.text).toBe(TYPED);
    expect(note()).toBeNull();
  });

  it("is written over one changed elsewhere by an edit made after that was said", async () => {
    await cut();
    const at = server("Theirs");
    await pass(30_100);
    expect(note()).toContain("Theirs");
    type("Mine after all");
    await pass(800);
    expect(at.text).toBe("Mine after all");
    expect(note()).toBeNull();
  });

  it("is saved ahead of a Stop when the timer still has the text the edit began from", async () => {
    await cut();
    const at = server();
    stops();
    await press("Stop");
    await pass(100);
    expect(at.text).toBe(TYPED);
    expect(sendStop).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "a" }), expect.anything(), undefined);
    expect(dropped()).toBeNull();
  });

  const stops = () => vi.mocked(sendStop).mockResolvedValue({ ok: true, value: { durationSeconds: 3600, discarded: false } });

  it("sends what was typed while a resend was on its way, without a read first", async () => {
    await cut();
    const at = server();
    let land = () => {};
    at.wait = new Promise<void>((done) => (land = done));
    await pass(30_100); // a read finds the server again, and the typed text goes once more
    type(`${TYPED}, done`);
    await pass(800);
    land();
    await pass(1_000);
    expect(at.text).toBe(`${TYPED}, done`);
    expect(note()).toBeNull();
  });

  it("is not written over one changed elsewhere that this tab never read", async () => {
    render(bar(snapshot(timer())));
    const at = server("Theirs");
    type(TYPED);
    await pass(800);
    expect(at.text).toBe("Theirs");
    expect(description().value).toBe(TYPED);
    expect(note()).toContain("Theirs");
    fireEvent.keyDown(description(), { key: "Enter" });
    await pass(0);
    expect(at.text).toBe(TYPED);
    expect(note()).toBeNull();
  });

  it("is not written over one changed elsewhere by a Stop, also when no read gets through", async () => {
    await cut();
    const at = server("Theirs");
    vi.mocked(getTimerAction).mockImplementation(lost);
    stops();
    await press("Stop");
    await pass(3_000);
    expect(sendStop).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "a" }), expect.anything(), undefined);
    expect(at.text).toBe("Theirs");
    expect(dropped()).toContain(TYPED);
    expect(dropped()).toContain("changed elsewhere");
  });

  it("can be copied when neither the save ahead of the Stop nor a read got an answer", async () => {
    await cut();
    stops();
    await press("Stop");
    await pass(3_000);
    expect(sendStop).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "a" }), expect.anything(), undefined);
    expect(dropped()).toContain(TYPED);
    expect(dropped()).toContain("may not have been saved");
  });

  it("does not keep a timer running when Stop refuses the text, and can be copied", async () => {
    render(bar(snapshot(timer())));
    vi.mocked(sendStop).mockResolvedValueOnce({ ok: false, code: "invalid", error: "Too long." });
    stops();
    type(TYPED);
    await press("Stop");
    await pass(0);
    expect(state()).toBe("idle");
    expect(sendStop).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }), expect.anything(), undefined);
    expect(dropped()).toContain(TYPED);
    expect(dropped()).toContain("Too long.");
  });

  it("is not carried by Stop over one changed elsewhere, and can still be copied", async () => {
    await cut();
    const at = server("Theirs");
    await pass(30_100); // a read finds the other description
    stops();
    await press("Stop");
    await pass(0);
    expect(at.text).toBe("Theirs");
    expect(sendStop).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "a" }), expect.anything(), undefined);
    expect(dropped()).toContain(TYPED);
  });

  it("is saved after a Stop that got no answer either, once a read gets through", async () => {
    await cut();
    vi.mocked(sendStop).mockResolvedValue(NO_ANSWER);
    await press("Stop");
    await pass(3_000);
    expect(description().value).toBe(TYPED);
    expect(note()).toMatch(/isn't saved/);
    vi.mocked(updateTimerAction).mockClear();
    const at = server();
    await pass(30_000);
    expect(at.text).toBe(TYPED);
    expect(note()).toBeNull();
  });

  it("can be copied when a read finds that the timer has ended, until that is dismissed", async () => {
    await cut();
    vi.mocked(getTimerAction).mockResolvedValue(IDLE);
    await pass(30_000);
    expect(state()).toBe("idle");
    expect(dropped()).toContain(TYPED);
    expect(note()).toBeNull();
    await press("Dismiss");
    expect(dropped()).toBeNull();
  });

  it("can be copied when the save is refused because the timer has ended", async () => {
    vi.mocked(getTimerAction).mockResolvedValue(IDLE);
    vi.mocked(updateTimerAction).mockResolvedValue({ ok: false, code: "not_found", error: "This timer isn't running anymore." });
    render(bar(snapshot(timer())));
    type(TYPED);
    await pass(800);
    expect(state()).toBe("idle");
    expect(dropped()).toContain(TYPED);
  });

  it("stays after a read when the server refused the text itself, and is not sent again by itself", async () => {
    server();
    vi.mocked(updateTimerAction).mockResolvedValue({ ok: false, code: "invalid", error: "Description can be at most 3000 characters." });
    render(bar(snapshot(timer())));
    type(TYPED);
    await pass(800);
    await pass(30_000);
    expect(description().value).toBe(TYPED);
    expect(note()).toContain("at most 3000 characters");
    expect(updateTimerAction).toHaveBeenCalledOnce();
  });

  it("does not hold up Stop when the server refused the text, and can still be copied", async () => {
    server();
    vi.mocked(updateTimerAction).mockResolvedValue({ ok: false, code: "invalid", error: "Too long." });
    vi.mocked(sendStop).mockResolvedValue({ ok: true, value: { durationSeconds: 3600, discarded: false } });
    render(bar(snapshot(timer())));
    type(TYPED);
    await pass(800);
    await press("Stop");
    expect(sendStop).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "a" }), expect.anything(), undefined);
    expect(dropped()).toContain(TYPED);
  });

  it("leaves nothing unsaved when a newer save got through after the lost one", async () => {
    let lose = () => {};
    let store = () => {};
    const first = new Promise<never>((_, reject) => (lose = () => reject(new TypeError("Failed to fetch"))));
    const second = new Promise<ReturnType<typeof saved>>((resolve) => (store = () => resolve(saved(`${TYPED}, done`))));
    vi.mocked(updateTimerAction).mockReturnValueOnce(first).mockReturnValueOnce(second);
    render(bar(snapshot(timer())));
    type(TYPED);
    await pass(800);
    type(`${TYPED}, done`);
    await pass(800);
    lose();
    await pass(0);
    store();
    await pass(0);
    expect(note()).toBeNull();
    vi.mocked(getTimerAction).mockResolvedValue(snapshot(timer({ description: "Theirs" })));
    await pass(30_000);
    expect(description().value).toBe("Theirs");
  });

  it("says why when a Stop fails over something typed since and the text was refused", async () => {
    await cut();
    server("Theirs");
    let answer = () => {};
    vi.mocked(sendStop).mockReturnValue(new Promise((resolve) => (answer = () => resolve(NO_ANSWER))));
    await press("Stop");
    type("Next thing");
    answer();
    await pass(3_000);
    expect(dropped()).toContain("changed elsewhere");
    expect(dropped()).toContain(TYPED);
  });

  it("can be copied when a Stop that carried it got no answer and something else was typed since", async () => {
    await cut();
    let answer = () => {};
    vi.mocked(sendStop).mockReturnValue(new Promise((resolve) => (answer = () => resolve(NO_ANSWER))));
    await press("Stop");
    type("Next thing");
    answer();
    await pass(3_000);
    expect(description().value).toBe("Next thing");
    expect(dropped()).toContain(TYPED);
  });

  it("stays after the next read when it was refused over the workspace, and is saved then", async () => {
    render(bar(snapshot(timer())));
    type(TYPED);
    await pass(800); // every action is refused
    expect(description().value).toBe(TYPED);
    expect(note()).toMatch(/isn't saved/);
    server();
    await pass(30_000);
    expect(description().value).toBe(TYPED);
    expect(updateTimerAction).toHaveBeenLastCalledWith("a", again(TYPED));
    expect(note()).toBeNull();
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
