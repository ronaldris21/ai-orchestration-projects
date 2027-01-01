// @vitest-environment jsdom
// CLK-446: the list of deleted workspaces, and what each answer to Restore does to its row.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreWorkspaceAction } from "@/app/(app)/actions";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { FormatProvider } from "@/lib/format/provider";
import { DeletedWorkspaces } from "./deleted-workspaces";

vi.mock("@/app/(app)/actions", () => ({ restoreWorkspaceAction: vi.fn() }));
const sent = vi.mocked(restoreWorkspaceAction);
const leave = vi.fn();
const REFUSAL = "This workspace can't be restored anymore.";

function show(names: string[], { purgeAt = "2027-01-15T10:00:00Z", timeZone = "UTC" } = {}) {
  const workspaces = names.map((name) => ({ id: `id-${name}`, name, purgeAt: new Date(purgeAt) }));
  return render(createElement(FormatProvider, { prefs: { ...DEFAULT_PREFERENCES, timeZone } }, createElement(DeletedWorkspaces, { workspaces, leave })));
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name: `Restore ${name}` });
const press = (name: string) => act(async () => (button(name).focus(), fireEvent.click(button(name))));
const idsSent = () => sent.mock.calls.map(([form]) => form.get("workspaceId"));

beforeEach(() => {
  sent.mockReset().mockResolvedValue({ ok: true });
  leave.mockReset();
});
afterEach(cleanup);

describe("the list", () => {
  it("is not there without a deleted workspace", () => {
    expect(show([]).container.innerHTML).toBe("");
  });

  it("has each name with the day it goes, in the person's time zone and with its year", () => {
    show(["Acme", "B"], { purgeAt: "2027-01-03T12:00:00Z", timeZone: "Pacific/Auckland" });
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((r) => r.querySelector("p")!.textContent)).toEqual(["Acme", "B"]);
    for (const row of rows) expect(row.textContent).toContain("Removed for good on Jan 4, 2027");
  });
});

describe("Restore", () => {
  it("sends the workspace of its row, then leaves the page", async () => {
    show(["Acme", "Beta"]);
    await press("Beta");
    expect(idsSent()).toEqual(["id-Beta"]);
    expect(leave.mock.calls).toEqual([["/tracker"]]);
  });

  it("is sent once while it is on its way, and the other rows wait", async () => {
    let answer!: (value: { ok: true }) => void;
    sent.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show(["Acme", "Beta"]);
    await press("Acme");
    expect(button("Acme").getAttribute("aria-busy")).toBe("true");
    expect(button("Beta").disabled).toBe(true);
    await press("Acme");
    await press("Beta");
    expect(idsSent()).toEqual(["id-Acme"]);
    expect(leave).not.toHaveBeenCalled();
    await act(async () => answer({ ok: true }));
    expect(leave).toHaveBeenCalledOnce();
  });

  it("says a refusal in its own row, keeps the focus there, and takes it away on the next press", async () => {
    sent.mockResolvedValueOnce({ ok: false, error: REFUSAL });
    show(["Acme", "Beta"]);
    await press("Beta");
    const [first, second] = screen.getAllByRole("listitem");
    expect(within(second!).getByRole("alert").textContent).toBe(REFUSAL);
    expect(within(first!).queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(button("Beta"));
    expect(leave).not.toHaveBeenCalled();
    await press("Acme");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(leave).toHaveBeenCalledOnce();
  });

  it("never claims a refusal when the answer was lost", async () => {
    sent.mockRejectedValue(new TypeError("Failed to fetch"));
    show(["Acme"]);
    await press("Acme");
    expect(screen.getByRole("alert").textContent).toBe("Couldn't confirm that the workspace was restored: no answer from the server. Check your connection and try again.");
    expect(leave).not.toHaveBeenCalled();
  });
});
