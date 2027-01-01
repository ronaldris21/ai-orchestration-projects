// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACTION_HEADER,
  isMoving,
  MOVE_LIMIT_MS,
  movingWorkspace,
  PAGE_HEADER,
  sendShownWorkspace,
  shellRedrawn,
  shownWorkspace,
  subscribeMoving,
  WORKSPACE_CHANGED,
  WORKSPACE_MISSING,
  workspaceFailure,
} from "./shown-workspace";

const show = (id: string, name: string) => (document.body.innerHTML = `<div data-workspace="${id}" data-workspace-name="${name}"></div>`);
const refused = (digest: string) => Object.assign(new Error("hidden"), { digest });
afterEach(() => (document.body.innerHTML = ""));

describe("shownWorkspace", () => {
  it("reads the workspace of the page on screen", () => {
    show("w1", "Acme");
    expect(shownWorkspace()).toEqual({ id: "w1", name: "Acme" });
  });

  it("is null outside the shell", () => expect(shownWorkspace()).toBeNull());
});

describe("workspaceFailure", () => {
  it("is null for any other error", () => {
    for (const error of [new Error("x"), new TypeError("Failed to fetch"), refused("123"), null, "WORKSPACE_CHANGED"]) {
      expect(workspaceFailure(error, null)).toBeNull();
    }
  });

  it("knows an action that did not say its workspace", () => {
    expect(workspaceFailure(refused(WORKSPACE_MISSING), { id: "w1" })).toBe("no-workspace");
  });

  it("says another workspace when the page still shows what it showed at the press", () => {
    show("w1", "Acme");
    expect(workspaceFailure(refused(WORKSPACE_CHANGED), { id: "w1" })).toBe("other-workspace");
    expect(workspaceFailure(refused(WORKSPACE_CHANGED), null)).toBe("other-workspace");
  });

  it("says the change was not confirmed when the page shows another workspace than at the press", () => {
    show("w2", "Beta");
    expect(workspaceFailure(refused(WORKSPACE_CHANGED), { id: "w1" })).toBe("moving-workspace");
  });
});

const redirected = () => Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/tracker;303;" });
/** A switch the test answers when it likes. */
function held() {
  let answer!: () => void;
  let fail!: (error: unknown) => void;
  const done = movingWorkspace(() => new Promise<void>((yes, no) => ((answer = yes), (fail = no))));
  done.catch(() => {});
  return { done, answer: () => answer(), fail: (error: unknown) => fail(error) };
}
/** An answer without a redirect: nothing moved, so whatever was left is over. */
const settle = () => movingWorkspace(async () => {});

describe("sendShownWorkspace", () => {
  const sent = vi.fn<typeof fetch>(async () => new Response());
  beforeEach(() => {
    show("w1", "Acme");
    sent.mockClear();
    window.fetch = sent;
    sendShownWorkspace();
  });
  afterEach(settle);

  const headersOf = () => Object.fromEntries(new Headers(sent.mock.lastCall![1]?.headers));

  type Call = (headers: Record<string, string>) => Parameters<typeof fetch>;
  it.each<[string, Call]>([
    ["a plain object", (h) => ["/x", { headers: h }]],
    ["Headers", (h) => ["/x", { headers: new Headers(h) }]],
    ["pairs", (h) => ["/x", { headers: Object.entries(h) }]],
    ["a Request", (h) => [new Request("http://app.test/x", { headers: h })]],
  ])("names the workspace on an action and on a page read whose headers are %s, and keeps the others", async (_what, call) => {
    for (const [mark, name] of [["next-action", ACTION_HEADER], ["rsc", PAGE_HEADER]] as const) {
      await window.fetch(...call({ [mark]: "1", accept: "text/x-component" }));
      expect(headersOf()).toEqual({ [mark]: "1", accept: "text/x-component", [name]: "w1" });
    }
  });

  it("names an action that also reads the page by the action's header alone", async () => {
    await window.fetch("/x", { headers: { "next-action": "a", rsc: "1" } });
    expect(headersOf()).toEqual({ "next-action": "a", rsc: "1", [ACTION_HEADER]: "w1" });
  });

  it("passes every other request through untouched", async () => {
    const init = { headers: { accept: "*/*" } };
    await window.fetch("/x", init);
    expect(sent.mock.lastCall).toEqual(["/x", init]);
    expect(sent.mock.lastCall![1]).toBe(init);
    await window.fetch("/x");
    expect(sent.mock.lastCall).toEqual(["/x", undefined]);
  });

  it("names nothing outside the shell", async () => {
    document.body.innerHTML = "";
    const init = { headers: { "next-action": "a" } };
    await window.fetch("/x", init);
    expect(sent.mock.lastCall![1]).toBe(init);
  });

  it("leaves page reads unnamed while this tab changes workspace, but not actions", async () => {
    held();
    await window.fetch("/x", { headers: { rsc: "1" } });
    expect(headersOf()).toEqual({ rsc: "1" });
    await window.fetch("/x", { headers: { "next-action": "a" } });
    expect(headersOf()).toEqual({ "next-action": "a", [ACTION_HEADER]: "w1" });
  });
});

describe("this tab's own switch or Leave", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(async () => {
    await settle();
    vi.useRealTimers();
  });

  it("is moving from the press until the shell is drawn again, and says so to its listeners", async () => {
    const heard: boolean[] = [];
    const stop = subscribeMoving(() => heard.push(isMoving()));
    const move = held();
    expect(isMoving()).toBe(true);
    move.fail(redirected());
    await expect(move.done).rejects.toThrow("NEXT_REDIRECT");
    expect(isMoving()).toBe(true);
    shellRedrawn();
    expect(isMoving()).toBe(false);
    expect(heard).toEqual([true, true, false]);
    stop();
  });

  it("is not ended by a redraw while the switch is still running", () => {
    held();
    shellRedrawn();
    expect(isMoving()).toBe(true);
  });

  it("gives up after the limit, and a redirect that arrives later starts a new one", async () => {
    const move = held();
    vi.advanceTimersByTime(MOVE_LIMIT_MS - 1);
    expect(isMoving()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isMoving()).toBe(false);
    move.fail(redirected());
    await expect(move.done).rejects.toThrow();
    expect(isMoving()).toBe(true);
    vi.advanceTimersByTime(MOVE_LIMIT_MS);
    expect(isMoving()).toBe(false);
  });

  it.each([
    ["a lost answer", new TypeError("Failed to fetch")],
    ["a failure on the server", new Error("hidden")],
  ])("is over at once after %s, and a refusal then says the change was not confirmed", async (_what, error) => {
    show("w1", "Acme");
    const move = held();
    expect(workspaceFailure(refused(WORKSPACE_CHANGED), { id: "w1" })).toBe("moving-workspace");
    move.fail(error);
    await expect(move.done).rejects.toBe(error);
    expect(isMoving()).toBe(false);
    expect(workspaceFailure(refused(WORKSPACE_CHANGED), { id: "w1" })).toBe("moving-workspace");
    expect(workspaceFailure(refused(WORKSPACE_MISSING), { id: "w1" })).toBe("no-workspace");
    shellRedrawn();
    expect(workspaceFailure(refused(WORKSPACE_CHANGED), { id: "w1" })).toBe("other-workspace");
  });

  it("is over at once after an answer without a redirect, and hands the answer on", async () => {
    show("w1", "Acme");
    await expect(movingWorkspace(async () => "refused to leave")).resolves.toBe("refused to leave");
    expect(isMoving()).toBe(false);
    expect(workspaceFailure(refused(WORKSPACE_CHANGED), { id: "w1" })).toBe("other-workspace");
  });
});
