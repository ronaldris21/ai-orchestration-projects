// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { updateTimerAction, updateTimerStartAction } from "@/app/(app)/tracker/actions";
import type { RunningTimer } from "@/app/(app)/tracker/timer-types";
import { TIMER_CHANGED } from "@/components/tracker/call-action";
import type { CalendarEntry } from "./types";
import { useRunningActions } from "./use-running-actions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/(app)/tracker/actions", () => ({ updateTimerAction: vi.fn(), updateTimerStartAction: vi.fn() }));

const timer: RunningTimer = { id: "a", description: "New", billable: false, startedAt: "2026-03-09T10:00:00.000Z", project: null, tags: [] };
const entry = { id: "a", description: "Old", billable: false } as CalendarEntry;
const refused = { ok: false, error: "no", code: "invalid" } as const;
const heard = vi.fn();
const actions = () => renderHook(() => useRunningActions({ patch: vi.fn(), notify: vi.fn() })).result.current;
const rename = () => actions().change(entry, { view: { description: "New" }, server: { description: "New" } });
const retime = () => actions().saveStart("a", new Date(timer.startedAt), false);

beforeEach(() => {
  heard.mockReset();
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
});
