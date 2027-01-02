import { afterEach, describe, expect, it, vi } from "vitest";
import { signInProblems, signInStatus } from "./sign-in-status";

describe("signInProblems", () => {
  it("names each part that has no settings, and the settings", () => {
    const signIn = { password: "on", google: "not configured", emailLink: "off", confirmEmail: "not configured" };
    expect(signInProblems(signIn)).toBe("sign-in: google not configured (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET), confirmEmail not configured (EMAIL_TRANSPORT)");
  });

  it("says nothing when all is as the product wants it, or for an app that predates the field", () => {
    for (const signIn of [{ password: "on", google: "off" }, {}, undefined, null, "on"]) expect(signInProblems(signIn)).toBeNull();
  });
});

describe("signInStatus", () => {
  afterEach(() => void vi.unstubAllGlobals());

  it("asks the app's health, and says nothing when it doesn't answer", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ signIn: { confirmEmail: "not configured" } }, { status: 503 }));
    expect(await signInStatus(1)).toBe("sign-in: confirmEmail not configured (EMAIL_TRANSPORT)");
    vi.stubGlobal("fetch", () => Promise.reject(new Error("down")));
    expect(await signInStatus(1)).toBeNull();
  });
});
