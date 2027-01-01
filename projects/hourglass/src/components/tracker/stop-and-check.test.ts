// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findMyTimerAction } from "@/app/(app)/tracker/actions";
import { NO_ANSWER, sendStop } from "./send-stop";
import { stopAndCheck } from "./stop-and-check";
import type { Clock } from "./use-elapsed";

vi.mock("@/app/(app)/tracker/actions", () => ({ findMyTimerAction: vi.fn() }));
vi.mock("./send-stop", async (original) => ({ ...(await original<typeof import("./send-stop")>()), sendStop: vi.fn() }));

const press = { id: "a", clickedAt: 0 };
const clock = {} as Clock;
const stop = () => stopAndCheck(press, clock, "text");

const notFound = () => vi.mocked(sendStop).mockResolvedValue({ ok: false, code: "not_found", error: "No timer is running." });
const refused = (digest: string) => () => vi.mocked(sendStop).mockRejectedValue(Object.assign(new Error("hidden"), { digest }));
const changed = refused("WORKSPACE_CHANGED");
const missing = refused("WORKSPACE_MISSING");

const IN_ACME = { id: "a", workspaceName: "Acme", here: false };
const HERE = { ...IN_ACME, here: true };
const LEFT = { ...IN_ACME, workspaceName: null };
const EXTENSION = "If this comes back, a browser extension may be blocking it.";

beforeEach(() => {
  vi.mocked(sendStop).mockReset();
  vi.mocked(findMyTimerAction).mockReset();
});
afterEach(() => vi.useRealTimers());

describe("stopAndCheck", () => {
  it.each([
    ["no timer here", notFound, IN_ACME, "Your timer is still running in Acme. Switch to Acme to stop it."],
    ["refused", changed, IN_ACME, "Your timer is still running in Acme. Switch to Acme to stop it."],
    ["refused, back in that workspace since", changed, HERE, "Your timer is still running in Acme. Press Stop again."],
    ["refused, no longer a member", changed, LEFT, "Your timer is still running in a workspace you are no longer in. Starting another timer ends it."],
    ["no header, runs elsewhere", missing, IN_ACME, `Your timer is still running in Acme. Switch to Acme to stop it. ${EXTENSION}`],
    ["no header, runs in the workspace the person is in", missing, HERE, `Your timer is still running in Acme. Reload the page and stop it there. ${EXTENSION}`],
  ])("%s", async (_what, answer, place, error) => {
    answer();
    vi.mocked(findMyTimerAction).mockResolvedValue(place);
    // `stopAgain` goes with that advice and with no other.
    expect(await stop()).toEqual({ ok: false, code: "other_workspace", error, ...(error.endsWith("Press Stop again.") && { stopAgain: true }) });
  });

  it.each([
    ["none runs", null],
    ["another one runs", { ...IN_ACME, id: "b" }],
  ])("says the timer was already stopped only when the server has it ended: %s", async (_what, place) => {
    for (const answer of [notFound, changed, missing]) {
      answer();
      vi.mocked(findMyTimerAction).mockResolvedValue(place);
      // `stale` goes with the one answer that says the session has left the page's workspace: no re-read then.
      expect(await stop()).toEqual({ ok: false, code: "not_found", error: "This timer was already stopped, maybe in another tab.", ...(answer === changed && { stale: true }) });
    }
  });

  it.each([
    ["fails", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["comes back empty", async () => undefined as never],
    ["gets no answer in 5 s", () => new Promise<never>(() => {})],
  ])("claims nothing when the question where it runs %s", async (_what, question) => {
    vi.useFakeTimers();
    notFound();
    vi.mocked(findMyTimerAction).mockImplementation(question);
    const answer = stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await answer).toEqual({ ok: false, code: "other_workspace", error: "Couldn't confirm that your timer stopped. Switch to the workspace where you started it to check." });
  });

  it("asks for a reload when a Stop refused for want of a workspace can't be checked", async () => {
    missing();
    vi.mocked(findMyTimerAction).mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await stop()).toEqual({ ok: false, code: "other_workspace", error: `Couldn't confirm that your timer stopped. Reload the page and stop it there. ${EXTENSION}` });
  });

  it("passes every other answer on without asking", async () => {
    for (const answer of [NO_ANSWER, { ok: true, value: { durationSeconds: 60, discarded: false } }, { ok: false, code: "conflict", error: "why" }] as const) {
      vi.mocked(sendStop).mockResolvedValue(answer);
      expect(await stop()).toBe(answer);
    }
    expect(sendStop).toHaveBeenLastCalledWith(press, clock, "text");
    expect(findMyTimerAction).not.toHaveBeenCalled();
  });
});
