import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Clock } from "./use-elapsed";

const T0 = Date.parse("2026-03-09T12:00:00.000Z");
/** The browser's clock, an hour behind the server's. */
const HOUR = 3_600_000;
let now = T0;
const clock: Clock = { now: () => now, setInterval: () => 0, clearInterval: () => {} };
const serverNow = () => new Date(now + HOUR).toISOString();

const STOPPED = { ok: true, value: { durationSeconds: 60, discarded: false } };
const late = () => ({ ok: false, code: "late", error: "late", serverNow: serverNow() });
const fetching = vi.fn<(url: string, init: RequestInit) => Promise<unknown>>();
const json = (body: unknown) => ({ type: "basic", json: async () => body });
const sent = (n: number) => JSON.parse(fetching.mock.calls[n]![1].body as string) as { id: string; agoMs: number; sentAt: number | null; description?: string };
const press = { id: "a", clickedAt: T0 };
/** What the shell's root element says of the page's workspace, or null outside it. */
let shell: { workspace: string; workspaceName: string } | null = null;

let stop: typeof import("./send-stop");
beforeEach(async () => {
  now = T0;
  fetching.mockReset();
  vi.stubGlobal("fetch", fetching);
  shell = null;
  vi.stubGlobal("document", { querySelector: () => shell && { dataset: shell } });
  vi.resetModules(); // the server's clock is learned once per page
  stop = await import("./send-stop");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("sendStop", () => {
  it("names the timer, the time since the press and the send time on the server's clock", async () => {
    stop.noteServerClock(serverNow(), clock);
    fetching.mockResolvedValue(json(STOPPED));
    now = T0 + 2_000;
    expect(await stop.sendStop(press, clock, "text")).toEqual(STOPPED);
    expect(fetching).toHaveBeenCalledExactlyOnceWith("/tracker/stop", expect.objectContaining({ method: "POST", redirect: "manual" }));
    expect(sent(0)).toEqual({ id: "a", agoMs: 2_000, sentAt: T0 + 2_000 + HOUR, description: "text" });
  });

  it("keeps the largest difference seen: a slow page makes it too small, never too large", async () => {
    const stamp = serverNow();
    stop.noteServerClock(stamp, clock);
    now += 8_000;
    stop.noteServerClock(stamp, clock);
    stop.noteServerClock("no date", clock);
    fetching.mockResolvedValue(json(STOPPED));
    await stop.sendStop(press, clock);
    expect(sent(0).sentAt).toBe(now + HOUR);
  });

  it("sends the same press once more, on the corrected clock, when it is refused as late", async () => {
    fetching.mockImplementationOnce(async () => {
      now += 1_500;
      return json(late());
    });
    fetching.mockResolvedValueOnce(json(STOPPED));
    now = T0 + 200;
    expect(await stop.sendStop(press, clock)).toEqual(STOPPED);
    expect(sent(0)).toMatchObject({ id: "a", agoMs: 200, sentAt: null });
    // Not a new press: the time since the first one has grown.
    expect(sent(1)).toMatchObject({ id: "a", agoMs: 1_700, sentAt: T0 + 1_700 + HOUR });
  });

  it("sets the difference from a late answer, also when it gets smaller", async () => {
    stop.noteServerClock(new Date(now + 2 * HOUR).toISOString(), clock);
    fetching.mockResolvedValueOnce(json(late())).mockResolvedValueOnce(json(STOPPED));
    await stop.sendStop(press, clock);
    expect(sent(1).sentAt).toBe(T0 + HOUR);
  });

  it("gives up on a second late answer", async () => {
    fetching.mockImplementation(async () => json(late()));
    expect(await stop.sendStop(press, clock)).toBe(stop.NO_ANSWER);
    expect(fetching).toHaveBeenCalledTimes(2);
  });

  it("does not send again once 5 s have passed", async () => {
    fetching.mockImplementation(async () => {
      now += 5_001;
      return json(late());
    });
    expect(await stop.sendStop(press, clock)).toBe(stop.NO_ANSWER);
    expect(fetching).toHaveBeenCalledTimes(1);
  });

  it("has one limit of 10 s for both sends, and an abort is no answer", async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    fetching.mockResolvedValueOnce(json(late()));
    fetching.mockImplementationOnce((_url, { signal }) => new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason as Error))));
    const answer = stop.sendStop(press, clock);
    await vi.waitFor(() => expect(fetching).toHaveBeenCalledTimes(2));
    limit.abort();
    expect(await answer).toBe(stop.NO_ANSWER);
    expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
    expect(fetching.mock.calls.map(([, init]) => init.signal)).toEqual([limit.signal, limit.signal]);
  });

  it("waits for the edits made before it, for 3 s at most", async () => {
    vi.useFakeTimers();
    try {
      fetching.mockImplementation(async () => json(STOPPED));
      let answer!: () => void;
      void stop.timerEdit(new Promise<void>((r) => (answer = r)));
      const stopped = stop.sendStop(press, clock);
      await vi.advanceTimersByTimeAsync(2_999);
      expect(fetching).not.toHaveBeenCalled();
      answer();
      expect(await stopped).toEqual(STOPPED);

      void stop.timerEdit(new Promise(() => {}));
      const second = stop.sendStop(press, clock);
      await vi.advanceTimersByTimeAsync(2_999);
      expect(fetching).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(await second).toEqual(STOPPED);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says when it was sent to the login page", async () => {
    fetching.mockResolvedValue({ type: "opaqueredirect" });
    expect(await stop.sendStop(press, clock)).toBe(stop.SIGNED_OUT);
  });

  it.each([null, "<html>", {}, { ok: false, code: "forbidden", error: "Wrong origin." }, { ok: "yes" }])("takes %j for no answer", async (body) => {
    fetching.mockResolvedValue(json(body));
    expect(await stop.sendStop(press, clock)).toBe(stop.NO_ANSWER);
  });

  it("takes a failed request or an answer that isn't JSON for no answer", async () => {
    fetching.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await stop.sendStop(press, clock)).toBe(stop.NO_ANSWER);
    fetching.mockResolvedValueOnce({ type: "basic", json: () => Promise.reject(new SyntaxError("<")) });
    expect(await stop.sendStop(press, clock)).toBe(stop.NO_ANSWER);
  });

  it.each(["not_found", "conflict", "invalid"])("passes the server's own %s on", async (code) => {
    const refused = { ok: false, code, error: "why" };
    fetching.mockResolvedValue(json(refused));
    expect(await stop.sendStop(press, clock)).toEqual(refused);
  });

  it("names the workspace the page shows, on both sends, and none outside the shell", async () => {
    shell = { workspace: "w1", workspaceName: "Acme" };
    fetching.mockResolvedValueOnce(json(late())).mockResolvedValue(json(STOPPED));
    await stop.sendStop(press, clock);
    shell = null;
    await stop.sendStop(press, clock);
    const named = fetching.mock.calls.map(([, init]) => new Headers(init.headers).get("x-action-workspace"));
    expect(named).toEqual(["w1", "w1", null]);
  });

  it.each(["WORKSPACE_CHANGED", "WORKSPACE_MISSING"])("rejects with %s when the server refused it for that, as an action does", async (digest) => {
    fetching.mockResolvedValue({ type: "basic", status: 409, json: async () => ({ digest }) });
    await expect(stop.sendStop(press, clock)).rejects.toMatchObject({ digest });
  });

  it("takes any other digest for no answer", async () => {
    fetching.mockResolvedValue({ type: "basic", status: 409, json: async () => ({ digest: "123" }) });
    expect(await stop.sendStop(press, clock)).toBe(stop.NO_ANSWER);
  });
});
