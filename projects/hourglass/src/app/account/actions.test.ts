// CLK-448: what the person is told for every answer of deleteMyAccount, and what the browser keeps. No database.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeleteAccountResult } from "@/server/account-deletion";
import { deleteAccountAction } from "./actions";

const ME = { user: { id: "me" }, sessionId: "s", activeWorkspaceId: null };
const seen = vi.hoisted(() => ({ steps: [] as string[], session: null as unknown }));
const server = vi.hoisted(() => ({ deleteMyAccount: vi.fn() }));
vi.mock("@/server/account-deletion", () => server);
vi.mock("@/server/context", () => ({ getSession: async () => seen.session }));
vi.mock("@/server/session-cookie", () => ({ clearSessionCookie: async () => void seen.steps.push("cookie cleared") }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => void seen.steps.push(`redraw ${path}`) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    seen.steps.push(`go to ${to}`);
    throw new Error("redirect");
  },
}));

const SOLO = "5f0c1f0e-5d0b-4a53-9a55-0d3c0c8f2b11";
const STUDIO = "0b9a6d1c-1c55-4f0e-8a3a-7d1f4b2e9c22";
const OUTDATED = "Your account was not deleted: this page was out of date. Check the account and the workspaces it names now, then try again.";

/** What the form shows, or null when the browser was sent elsewhere. */
async function press(answer: DeleteAccountResult, password = "typed", listed: { account?: string; goes: string[] } = { account: "me", goes: [SOLO, STUDIO] }) {
  server.deleteMyAccount.mockResolvedValue(answer);
  const form = new FormData();
  form.set("password", password);
  if (listed.account !== undefined) form.set("account", listed.account);
  for (const id of listed.goes) form.append("goes", id);
  try {
    return (await deleteAccountAction(undefined, form))?.error;
  } catch (err) {
    if (err instanceof Error && err.message === "redirect") return null;
    throw err;
  }
}

beforeEach(() => {
  seen.steps = [];
  seen.session = ME;
  server.deleteMyAccount.mockReset();
});

const owned = [{ id: "w", name: "Studio", others: 2 }];

describe("deleteAccountAction", () => {
  it.each<[string, DeleteAccountResult, string]>([
    ["a wrong password", { ok: false, code: "wrong-password" }, "That password is not correct."],
    ["rows that something else held", { ok: false, code: "busy" }, "Something else was changing your account. Try again."],
    ["a product without passwords", { ok: false, code: "not-available" }, "An account can't be deleted here yet."],
    ["too many tries", { ok: false, retryAfter: 30 }, "Too many failed attempts. Try again in 30 seconds."],
  ])("says why for %s, and stays on the page", async (_what, answer, text) => {
    expect(await press(answer)).toBe(text);
    expect(seen.steps).toEqual([]);
  });

  it("draws the lists again when a workspace turned out to be shared", async () => {
    expect(await press({ ok: false, code: "owns-shared", workspaces: owned })).toBe("Your account was not deleted: other people work in a workspace you own.");
    expect(seen.steps).toEqual(["redraw /account/delete"]);
  });

  it("draws the page again when it named another account or not every workspace", async () => {
    expect(await press({ ok: false, code: "page-outdated" })).toBe(OUTDATED);
    expect(seen.steps).toEqual(["redraw /account/delete"]);
  });

  it.each([
    ["no account", { goes: [] }],
    ["an empty account", { account: "", goes: [] }],
    ["a workspace that is no id", { account: "me", goes: [SOLO, "x"] }],
  ])("takes a form with %s for an old page, and asks nothing of the server", async (_what, listed) => {
    expect(await press({ ok: true }, "typed", listed)).toBe(OUTDATED);
    expect(seen.steps).toEqual(["redraw /account/delete"]);
    expect(server.deleteMyAccount).not.toHaveBeenCalled();
  });

  it("takes what is no form at all for an old page", async () => {
    expect((await deleteAccountAction(undefined, "x" as unknown as FormData))?.error).toBe(OUTDATED);
  });

  it("clears the cookie, then shows the last page", async () => {
    expect(await press({ ok: true }, "the password")).toBeNull();
    expect(seen.steps).toEqual(["cookie cleared", "go to /account/deleted"]);
    expect(server.deleteMyAccount).toHaveBeenCalledExactlyOnceWith(ME, "the password", { account: "me", goes: [SOLO, STUDIO] }, expect.objectContaining({ headers: expect.any(Headers) }));
  });

  it("asks for a login, then comes back, when the session ended meanwhile", async () => {
    expect(await press({ ok: false, code: "session-ended" })).toBeNull();
    expect(seen.steps).toEqual(["go to /login?next=%2Faccount%2Fdelete"]);
  });

  it("does nothing without a session", async () => {
    seen.session = null;
    expect(await press({ ok: true })).toBeNull();
    expect(seen.steps).toEqual(["go to /login?next=%2Faccount%2Fdelete"]);
    expect(server.deleteMyAccount).not.toHaveBeenCalled();
  });
});
