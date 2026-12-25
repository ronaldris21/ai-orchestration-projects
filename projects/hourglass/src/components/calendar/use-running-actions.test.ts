// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findMyTimerAction, updateTimerAction, updateTimerStartAction } from "@/app/(app)/tracker/actions";
import type { RunningTimer } from "@/app/(app)/tracker/timer-types";
import { TIMER_CHANGED } from "@/components/tracker/call-action";
import { WORKSPACE_CHANGED } from "@/lib/shown-workspace";
import type { CalendarEntry } from "./types";
import { useRunningActions } from "./use-running-actions";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh }) }));
vi.mock("@/app/(app)/tracker/actions", () => ({ findMyTimerAction: vi.fn(), updateTimerAction: vi.fn(), updateTimerStartAction: vi.fn() }));

const timer: RunningTimer = { id: "a", description: "New", billable: false, startedAt: "2026-03-09T10:00:00.000Z", project: null, tags: [] };
const entry = { id: "a", description: "Old", billable: false } as CalendarEntry;
const refused = { ok: false, error: "no", code: "invalid" } as const;
const heard = vi.fn();
const page = { patch: vi.fn(), notify: vi.fn(), say: vi.fn(), close: vi.fn() };
const actions = () => renderHook(() => useRunningActions(page)).result.current;
const rename = () => actions().change(entry, { view: { description: "New" }, server: { description: "New" } });
const retime = () => actions().saveStart("a", new Date(timer.startedAt), false, new Date(timer.startedAt));

beforeEach(() => {
  heard.mockReset();
  refresh.mockReset();
  for (const fn of Object.values(page)) fn.mockReset();
  window.addEventListener(TIMER_CHANGED, heard);
});

afterEach(() => {
  window.removeEventListener(TIMER_CHANGED, heard);
  cleanup();
});

describe("useRunningActions", () => {
  it.each([
    ["a new name", rename, updateTimerAction],
    ["a new start", retime, updateTimerStartAction],
  ] as const)("tells the header about %s once the server has it", async (_what, write, action) => {
    vi.mocked(action).mockResolvedValue({ ok: true, value: timer });
    await write();
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["name", rename, updateTimerAction],
    ["start", retime, updateTimerStartAction],
  ] as const)("says nothing of a refused %s", async (_what, write, action) => {
    vi.mocked(action).mockResolvedValue(refused);
    await write();
    expect(heard).not.toHaveBeenCalled();
  });

  it.each([
    ["name", rename, updateTimerAction],
    ["start", retime, updateTimerStartAction],
  ] as const)("does not let Stop overtake a new %s that has no answer yet", async (_what, write, action) => {
    const stop = vi.fn(async () => ({ type: "basic", json: async () => ({ ok: true, value: { durationSeconds: 60, discarded: false } }) }));
    vi.stubGlobal("fetch", stop);
    let answer!: (r: { ok: true; value: RunningTimer }) => void;
    vi.mocked(action).mockReturnValue(new Promise((r) => (answer = r)));
    const written = write();
    const stopped = actions().stop("a");
    await new Promise((r) => setTimeout(r));
    expect(stop).not.toHaveBeenCalled();
    answer({ ok: true, value: timer });
    await written;
    expect(await stopped).toBe(true);
    expect(stop).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it.each([
    ["name", rename, updateTimerAction],
    ["start", retime, updateTimerStartAction],
  ] as const)("says why a %s was refused over the workspace, and does not draw the page again", async (what, write, action) => {
    vi.mocked(action).mockRejectedValue(Object.assign(new Error("hidden"), { digest: WORKSPACE_CHANGED }));
    await write();
    expect(page.notify).toHaveBeenCalledExactlyOnceWith({ kind: "error", text: expect.stringMatching(/^That didn't go through: this page shows/) as string });
    if (what === "name") expect(page.patch).toHaveBeenLastCalledWith("a", { description: "Old" });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("says where the timer still runs when Stop finds none here, and draws the page again only when it has ended", async () => {
    vi.stubGlobal("fetch", async () => ({ type: "basic", json: async () => ({ ok: false, code: "not_found", error: "No timer is running." }) }));
    vi.mocked(findMyTimerAction).mockResolvedValueOnce({ id: "a", workspaceName: "Acme", here: false });
    expect(await actions().stop("a")).toBe(false);
    expect(page.say).toHaveBeenCalledExactlyOnceWith("a", "Your timer is still running in Acme. Switch to Acme to stop it.");
    expect(page.notify).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();

    vi.mocked(findMyTimerAction).mockResolvedValueOnce(null);
    expect(await actions().stop("a")).toBe(false);
    expect(page.notify).toHaveBeenCalledExactlyOnceWith({ kind: "error", text: "This timer was already stopped, maybe in another tab." });
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
