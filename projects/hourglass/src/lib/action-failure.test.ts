import { redirect, unstable_isUnrecognizedActionError } from "next/navigation";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actionFailure, attempt, failureText, loginHref, type ActionFailure } from "./action-failure";
import { WORKSPACE_CHANGED, WORKSPACE_MISSING } from "./shown-workspace";

/** What `fetch(..., { redirect: "manual" })` answers to the check for a session cookie. */
const probe = vi.fn<(url: string, init: RequestInit) => Promise<{ type: string }>>();

beforeEach(() => {
  probe.mockReset().mockResolvedValue({ type: "basic" });
  vi.stubGlobal("fetch", probe);
  vi.stubGlobal("window", { location: { href: "http://app.test/profile" } });
});
afterEach(() => vi.unstubAllGlobals());

const thrownBy = (fn: () => never) => {
  try {
    return fn();
  } catch (error) {
    return error;
  }
};
/** What Next throws when the answer to an action is not one it can read, such as the login page's. */
const unreadable = new Error("An unexpected response was received from the server.");

describe("actionFailure", () => {
  it("throws Next's redirect on, so that it still navigates", async () => {
    const error = thrownBy(() => redirect("/login"));
    await expect(actionFailure(error)).rejects.toBe(error);
  });

  it("knows an action the server does not recognize", async () => {
    const error = new UnrecognizedActionError("not found");
    expect(unstable_isUnrecognizedActionError(error)).toBe(true);
    expect(await actionFailure(error)).toBe("outdated");
  });

  it("calls a failed fetch unanswered", async () => {
    expect(await actionFailure(new TypeError("Failed to fetch"))).toBe("no-answer");
    expect(probe).not.toHaveBeenCalled();
  });

  it("calls what the server threw a server error", async () => {
    expect(await actionFailure(Object.assign(new Error("hidden"), { digest: "123" }))).toBe("server-error");
    expect(probe).not.toHaveBeenCalled();
  });

  it("asks whether the page still loads before saying signed out", async () => {
    expect(await actionFailure(unreadable)).toBe("server-error");
    probe.mockResolvedValue({ type: "opaqueredirect" });
    expect(await actionFailure(unreadable)).toBe("signed-out");
    expect(probe).toHaveBeenLastCalledWith("http://app.test/profile", { method: "HEAD", redirect: "manual", cache: "no-store" });
  });

  it("does not guess signed out when that question fails too", async () => {
    probe.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await actionFailure(unreadable)).toBe("server-error");
  });
});

describe("failureText", () => {
  const said = (failure: ActionFailure) => failureText(failure, { tried: "save it", done: "it was saved" });

  it("says it did not happen only when the action cannot have run", () => {
    expect(said("signed-out")).toMatch(/^Couldn't save it: you are signed out\./);
    expect(said("outdated")).toMatch(/^Couldn't save it: the app was updated/);
    expect(said("no-answer")).toMatch(/^Couldn't confirm that it was saved: no answer/);
    expect(said("server-error")).toMatch(/^Couldn't confirm that it was saved: something went wrong/);
  });

  it("returns to the same page after logging in", () => {
    expect(loginHref("/profile")).toBe("/login?next=%2Fprofile");
  });
});

describe("an action refused over its workspace", () => {
  const changed = Object.assign(new Error("hidden"), { digest: WORKSPACE_CHANGED });
  const missing = Object.assign(new Error("hidden"), { digest: WORKSPACE_MISSING });
  let shown: { workspace: string; workspaceName: string } | null = null;
  const show = (workspace: string, workspaceName: string) => (shown = { workspace, workspaceName });

  beforeEach(() => {
    show("w1", "Acme");
    vi.stubGlobal("document", { querySelector: () => shown && { dataset: shown } });
  });

  const OTHER = "this page shows Acme, but you are now in another workspace. If you switched in another tab, switch back there and try again. Otherwise reload the page.";
  const MOVING = "your change of workspace was not confirmed yet. Check the workspace name and try again. If this comes back, reload the page.";
  const NONE = "Hourglass couldn't tell which workspace this page shows. Reload the page and try again. If this comes back, a browser extension may be blocking it.";
  const write = { tried: "add the tag", done: "the tag was added" };
  const read = { tried: "load more entries", done: null };

  it("is told apart from a server error", async () => {
    expect(await actionFailure(changed)).toBe("other-workspace");
    expect(await actionFailure(changed, { id: "w2" })).toBe("moving-workspace");
    expect(await actionFailure(missing)).toBe("no-workspace");
    expect(probe).not.toHaveBeenCalled();
  });

  it.each([
    ["other-workspace", OTHER],
    ["moving-workspace", MOVING],
    ["no-workspace", NONE],
  ] as const)("%s: a write saved nothing, a read just did not load", (failure, reason) => {
    expect(failureText(failure, write)).toBe(`Couldn't add the tag, nothing was saved: ${reason}`);
    expect(failureText(failure, read)).toBe(`Couldn't load more entries: ${reason}`);
  });

  it("names no workspace it can't read", () => {
    shown = null;
    expect(failureText("other-workspace", write)).toBe(
      "Couldn't add the tag, nothing was saved: this page shows another workspace than the one you are in now. If you switched in another tab, switch back there and try again. Otherwise reload the page.",
    );
  });

  it("never says a read may have happened", () => {
    expect(failureText("no-answer", read)).toMatch(/^Couldn't load more entries: no answer/);
  });

  it("is returned as the caller's own refusal, told from the workspace shown at the press", async () => {
    const run = async () => {
      show("w2", "Beta");
      throw changed;
    };
    expect(await attempt(run, write, (text) => ({ error: text }))).toEqual({ error: `Couldn't add the tag, nothing was saved: ${MOVING}` });
  });

  it("leaves an answer and Next's redirect alone", async () => {
    expect(await attempt(async () => ({ ok: true }), write, () => ({ ok: false }))).toEqual({ ok: true });
    const error = thrownBy(() => redirect("/login"));
    const run = async () => {
      throw error;
    };
    await expect(attempt(run, write, (text) => text)).rejects.toBe(error);
  });
});
