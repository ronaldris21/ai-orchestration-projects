import { describe, expect, it } from "vitest";
import type { Command } from "./args";
import { type Clock, DEADLINE_MS, QUIET_MS, RequestTracker, actionRedirect, drain, expectFor, pendingRedirect, settle } from "./settle";

const TARGET = new URL("http://localhost:3300");

/** Manual time: `sleep` advances it, and actions scheduled with `at` run when it passes their time. */
function fakeClock() {
  let time = 0;
  const actions: { at: number; run: () => void }[] = [];
  const clock: Clock = {
    now: () => time,
    async sleep(ms) {
      time += ms;
      for (const a of actions.filter((x) => x.at <= time)) {
        actions.splice(actions.indexOf(a), 1);
        a.run();
      }
      for (let i = 0; i < 3; i++) await Promise.resolve();
    },
  };
  return { clock, at: (ms: number, run: () => void) => void actions.push({ at: ms, run }) };
}

function setup() {
  const fake = fakeClock();
  const tracker = new RequestTracker(TARGET, fake.clock);
  return { ...fake, tracker };
}

/** Starts the settle and records whether it has resolved by the time `at` fires. */
function watch<T>(promise: Promise<T>) {
  const state = { done: false };
  void promise.then(() => (state.done = true));
  return state;
}

describe("settle never reports ok while a write is pending (unawaited-write-reports-ok)", () => {
  it("waits past the old 300 ms + 5 s window for a slow write, then reports it", async () => {
    const { tracker, clock, at } = setup();
    const post = {};
    const m = tracker.mark();
    tracker.started(post, "POST", "http://localhost:3300/x?secret=1");
    const result = settle(tracker, m, "none", clock);
    const state = watch(result);
    let doneAt6000: boolean | null = null;
    at(6000, () => {
      doneAt6000 = state.done;
      tracker.finished(post, 200);
    });
    const out = await result;
    expect(doneAt6000).toBe(false);
    expect(out).toEqual({ ok: true, writes: [{ method: "POST", path: "/x", status: 200 }] });
  });

  it("fails at the deadline, naming the write that is still pending", async () => {
    const { tracker, clock } = setup();
    const m = tracker.mark();
    tracker.started({}, "POST", "http://localhost:3300/x");
    const out = await settle(tracker, m, "none", clock);
    expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/write still pending after 10 s: POST \/x/) });
    expect(clock.now()).toBeGreaterThanOrEqual(DEADLINE_MS);
  });

  it("fails when the write is aborted or answers with an error status", async () => {
    for (const [finish, message] of [
      [(t: RequestTracker, r: object) => t.failed(r, "net::ERR_ABORTED"), "write failed: POST /x → net::ERR_ABORTED"],
      [(t: RequestTracker, r: object) => t.finished(r, 500), "write failed: POST /x → 500"],
    ] as const) {
      const { tracker, clock, at } = setup();
      const req = {};
      const m = tracker.mark();
      tracker.started(req, "POST", "http://localhost:3300/x");
      at(200, () => finish(tracker, req));
      expect(await settle(tracker, m, "none", clock)).toMatchObject({ ok: false, error: message });
    }
  });

  it("counts a write as landed when the page navigates away after the server answered", async () => {
    const { tracker, clock, at } = setup();
    const req = {};
    const m = tracker.mark();
    tracker.started(req, "POST", "http://localhost:3300/x");
    at(100, () => tracker.responded(req, 200));
    at(150, () => tracker.failed(req, "net::ERR_ABORTED"));
    expect(await settle(tracker, m, "write", clock)).toEqual({ ok: true, writes: [{ method: "POST", path: "/x", status: 200 }] });
  });

  it("fails an expected write that never comes, even though only GETs were seen", async () => {
    const { tracker, clock, at } = setup();
    const get = {};
    const m = tracker.mark();
    tracker.started(get, "GET", "http://localhost:3300/rsc");
    at(100, () => tracker.finished(get, 200));
    expect(await settle(tracker, m, "write", clock)).toMatchObject({ ok: false, error: "no write observed after 10 s" });
  });

  it("fails an expected submit that sent no request", async () => {
    const { tracker, clock } = setup();
    expect(await settle(tracker, tracker.mark(), "request", clock)).toMatchObject({ ok: false, error: "submit produced no request in 10 s" });
  });

  it("is ok after a quiet window when nothing was expected and nothing was sent", async () => {
    const { tracker, clock } = setup();
    expect(await settle(tracker, tracker.mark(), "none", clock)).toEqual({ ok: true, writes: [] });
    expect(clock.now()).toBeGreaterThanOrEqual(QUIET_MS);
  });

  it("is not blocked by a GET that stays pending", async () => {
    const { tracker, clock } = setup();
    const m = tracker.mark();
    tracker.started({}, "GET", "http://localhost:3300/stream");
    expect(await settle(tracker, m, "none", clock)).toMatchObject({ ok: true, writes: [] });
  });

  it("ignores requests to other origins", async () => {
    const { tracker, clock } = setup();
    const m = tracker.mark();
    tracker.started({}, "POST", "http://example.invalid/x");
    tracker.started({}, "POST", "http://localhost:3301/x");
    expect(await settle(tracker, m, "none", clock)).toEqual({ ok: true, writes: [] });
  });
});

describe("drain", () => {
  it("waits for a write started in an earlier step", async () => {
    const { tracker, clock, at } = setup();
    const post = {};
    tracker.started(post, "POST", "http://localhost:3300/x");
    const result = drain(tracker, clock);
    const state = watch(result);
    let doneAt1000: boolean | null = null;
    at(1000, () => {
      doneAt1000 = state.done;
      tracker.finished(post, 200);
    });
    expect(await result).toMatchObject({ ok: true });
    expect(doneAt1000).toBe(false);
  });

  it("fails when a pending write never finishes, and when it fails", async () => {
    const stuck = setup();
    stuck.tracker.started({}, "POST", "http://localhost:3300/x");
    expect(await drain(stuck.tracker, stuck.clock)).toMatchObject({ ok: false, error: expect.stringMatching(/write still pending/) });

    const broken = setup();
    const req = {};
    broken.tracker.started(req, "POST", "http://localhost:3300/x");
    broken.at(100, () => broken.tracker.finished(req, 502));
    expect(await drain(broken.tracker, broken.clock)).toMatchObject({ ok: false, error: "write failed: POST /x → 502" });
  });

  it("is ok at once when nothing is pending", async () => {
    const { tracker, clock } = setup();
    expect(await drain(tracker, clock)).toEqual({ ok: true, writes: [] });
    expect(clock.now()).toBe(0);
  });
});

describe("expectFor", () => {
  const field = { label: "Name" };
  const cases: [string, Command, boolean, string][] = [
    ["timer start", { name: "timer", action: "start" }, false, "write"],
    ["timer stop", { name: "timer", action: "stop" }, false, "write"],
    ["timer state", { name: "timer", action: "state" }, false, "none"],
    ["fill --submit", { name: "fill", field, value: "x", submit: true }, false, "request"],
    ["select --submit", { name: "select", field, option: "x", submit: true }, false, "request"],
    ["fill without submit", { name: "fill", field, value: "x", submit: false }, false, "none"],
    ["click with an accepted dialog", { name: "click", target: { text: "Remove" } }, true, "request"],
    ["click without a dialog", { name: "click", target: { text: "Remove" } }, false, "none"],
    ["timer start with an accepted dialog", { name: "timer", action: "start" }, true, "write"],
  ];
  it.each(cases)("%s", (_, command, accepted, expected) => {
    expect(expectFor(command, accepted)).toBe(expected);
  });

  it("a click on a submit button expects the request, a click elsewhere does not", () => {
    const click: Command = { name: "click", target: { text: "Accept invite" } };
    expect(expectFor(click, false, true)).toBe("request");
    expect(expectFor(click, false, false)).toBe("none");
  });

  it("a submit click waits for a request that starts later than QUIET_MS (CLK-90)", async () => {
    const { tracker, clock, at } = setup();
    const m = tracker.mark();
    const req = {};
    at(QUIET_MS + 700, () => tracker.started(req, "POST", "http://localhost:3300/invite/t"));
    at(QUIET_MS + 800, () => tracker.finished(req, 303));
    const result = await settle(tracker, m, expectFor({ name: "click", target: { text: "Accept invite" } }, false, true), clock);
    expect(result).toMatchObject({ ok: true, writes: [{ method: "POST", path: "/invite/t", status: 303 }] });
  });
});

describe("server action redirects (CLK-90)", () => {
  it("reads the path from x-action-redirect and ignores anything that leaves the origin", () => {
    expect(actionRedirect({ "x-action-redirect": "/tracker;push" })).toBe("/tracker");
    expect(actionRedirect({ "x-action-redirect": "/invite/abc?x=1;replace" })).toBe("/invite/abc?x=1");
    expect(actionRedirect({ "x-action-redirect": "//evil.test/;push" })).toBeUndefined();
    expect(actionRedirect({ "x-action-redirect": "https://evil.test/;push" })).toBeUndefined();
    expect(actionRedirect({})).toBeUndefined();
  });

  it("records the redirect on the write and reports the last one", () => {
    const { tracker } = setup();
    const m = tracker.mark();
    const [a, b] = [{}, {}];
    tracker.started(a, "POST", "http://localhost:3300/signup");
    tracker.responded(a, 200, "/invite/t");
    tracker.finished(a, null);
    tracker.started(b, "POST", "http://localhost:3300/invite/t");
    tracker.responded(b, 200, "/tracker");
    tracker.finished(b, null);
    expect(pendingRedirect(tracker.since(m).writes)).toBe("/tracker");
    expect(pendingRedirect([{ method: "POST", path: "/x", status: 200 }])).toBeUndefined();
  });
});
