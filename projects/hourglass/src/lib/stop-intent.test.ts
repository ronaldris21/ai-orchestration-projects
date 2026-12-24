import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dropUnansweredAction, readStopIntent, STOP_ANSWER_LIMIT_MS, withinStopLimit } from "./stop-intent";

describe("readStopIntent", () => {
  it("reads the timer and the press", () => {
    expect(readStopIntent("0b9d0a52-6f0e-4d8e-9b57-1f7f1f0a2c11.1798112710386")).toEqual({ id: "0b9d0a52-6f0e-4d8e-9b57-1f7f1f0a2c11", clickedAt: 1798112710386 });
  });

  it.each([undefined, "", "abc", "abc.", "abc.soon", ".1798112710386", "abc.-5"])("has nothing for %j", (value) => {
    expect(readStopIntent(value)).toBeUndefined();
  });
});

describe("withinStopLimit", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("passes on an answer, or a failure, that comes in time", async () => {
    const limit = new AbortController();
    await expect(withinStopLimit(limit, async () => "stopped")).resolves.toBe("stopped");
    await expect(withinStopLimit(limit, () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
    await vi.advanceTimersByTimeAsync(STOP_ANSWER_LIMIT_MS);
    expect(limit.signal.aborted).toBe(false);
  });

  it("fails a send with no answer once the limit has passed, and says so to the send", async () => {
    const limit = new AbortController();
    const settled = vi.fn();
    void withinStopLimit(limit, () => new Promise(() => {})).catch(settled);
    await vi.advanceTimersByTimeAsync(STOP_ANSWER_LIMIT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledOnce();
    expect(limit.signal.aborted).toBe(true);
  });
});

describe("dropUnansweredAction", () => {
  afterEach(() => void vi.unstubAllGlobals());

  it("rewrites the history entry only on the page the press was made on", () => {
    const replaceState = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/projects", href: "http://app/projects" }, history: { replaceState } });
    dropUnansweredAction("/tags");
    expect(replaceState).not.toHaveBeenCalled();
    dropUnansweredAction("/projects");
    expect(replaceState).toHaveBeenCalledWith(null, "", "http://app/projects");
  });
});
