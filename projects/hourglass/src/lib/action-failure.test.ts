import { redirect, unstable_isUnrecognizedActionError } from "next/navigation";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actionFailure, failureText, loginHref, type ActionFailure } from "./action-failure";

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
