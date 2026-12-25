// @vitest-environment jsdom
// Every settings form keeps what was typed and says what happened when its action is refused by a throw (CLK-377).
// The digest is written out, as the browser gets it: nothing else of a server error reaches the page.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renameWorkspaceAction } from "@/app/(app)/actions";
import { removeDefaultRateAction, setCurrencyAction, setDefaultRateAction } from "./actions";
import { CurrencyForm } from "./currency-form";
import { DefaultRate } from "./default-rate";
import { WorkspaceNameForm } from "./workspace-name-form";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh }) }));
vi.mock("./actions", () => ({ setDefaultRateAction: vi.fn(), removeDefaultRateAction: vi.fn(), setCurrencyAction: vi.fn() }));
vi.mock("@/app/(app)/actions", () => ({ renameWorkspaceAction: vi.fn() }));

const refusal = () => Object.assign(new Error("hidden"), { digest: "WORKSPACE_CHANGED" });
const said = (what: string) =>
  `Couldn't ${what}, nothing was saved: this page shows Acme, but you are now in another workspace. If you switched in another tab, switch back there and try again. Otherwise reload the page.`;

const rates = [{ id: 7, value: "40.00", amount: "40.00 USD per hour", date: "2026-01-01", label: "40.00 USD per hour, from Jan 1, 2026" }];
const rateForm = () => createElement(DefaultRate, { workspaceId: "w1", currency: "USD", today: "2026-03-09", hasRates: true, rates, kept: [] });
const currencyForm = () => createElement(CurrencyForm, { workspaceId: "w1", currency: "USD", options: ["USD", "EUR"].map((code) => ({ code, label: code })) });
const nameForm = () => createElement(WorkspaceNameForm, { name: "Acme", canEdit: true });

const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement | HTMLSelectElement).value;
const type = (label: string, to: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: to } });
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));
const alerts = () => screen.getAllByRole("alert").map((node) => node.textContent);

beforeEach(() => {
  vi.mocked(setDefaultRateAction).mockReset().mockRejectedValue(refusal());
  vi.mocked(removeDefaultRateAction).mockReset().mockRejectedValue(refusal());
  vi.mocked(setCurrencyAction).mockReset().mockRejectedValue(refusal());
  vi.mocked(renameWorkspaceAction).mockReset().mockRejectedValue(refusal());
  refresh.mockReset();
  document.body.innerHTML = '<div data-workspace="w1" data-workspace-name="Acme"></div>';
});
afterEach(() => {
  cleanup();
  expect(refresh).not.toHaveBeenCalled();
});

describe("the rate form", () => {
  it("keeps the rate, the start and the date of a refused save", async () => {
    render(rateForm());
    type("Default hourly rate (USD)", "55");
    type("Start date", "2026-02-01");
    await press("Save rate");
    expect(alerts()).toEqual([said("save the rate")]);
    expect([value("Default hourly rate (USD)"), value("Starts"), value("Start date")]).toEqual(["55", "date", "2026-02-01"]);
  });

  it("keeps a pick of the start that differs from the one it opened with", async () => {
    render(rateForm());
    type("Starts", "beginning");
    await press("Save rate");
    expect(alerts()).toEqual([said("save the rate")]);
    expect(value("Starts")).toBe("beginning");
  });

  it("shows what was sent after a refusal, also when the state never saw it typed", async () => {
    render(rateForm());
    // Set without a change event, as a value typed before the scripts load is.
    (screen.getByLabelText("Default hourly rate (USD)") as HTMLInputElement).value = "55";
    await press("Save rate");
    expect(value("Default hourly rate (USD)")).toBe("55");
  });

  it("shows the button busy, and the value in place, until the save is answered", async () => {
    let answer!: (value: { ok: true }) => void;
    vi.mocked(setDefaultRateAction).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(rateForm());
    type("Default hourly rate (USD)", "55");
    await press("Save rate");
    expect(screen.getByRole("button", { name: "Save rate" }).getAttribute("aria-busy")).toBe("true");
    expect(value("Default hourly rate (USD)")).toBe("55");
    await act(async () => answer({ ok: true }));
    expect(screen.getByRole("button", { name: "Save rate" }).hasAttribute("aria-busy")).toBe(false);
    expect(screen.getByRole("status").textContent).toBe("Rates updated.");
  });

  it("says in the dialog why a rate was not removed", async () => {
    render(rateForm());
    await press("Remove 40.00 USD per hour, from Jan 1, 2026");
    await press("Remove rate");
    expect(alerts()).toEqual([said("remove the rate")]);
    expect(screen.getByRole("dialog", { name: "Remove this rate?" })).toBeTruthy();
  });
});

describe("the currency form", () => {
  it("keeps the picked currency of a refused change", async () => {
    render(currencyForm());
    type("Currency", "EUR");
    await press("Update currency");
    expect(alerts()).toEqual([said("change the currency")]);
    expect(value("Currency")).toBe("EUR");
  });

  it("says in the dialog why a confirmed change was not made", async () => {
    vi.mocked(setCurrencyAction).mockResolvedValueOnce({ ok: false, code: "confirm", error: "1 rate stops applying." });
    render(currencyForm());
    type("Currency", "EUR");
    await press("Update currency");
    await press("Change to EUR");
    expect(alerts()).toEqual([said("change the currency")]);
    expect(screen.getByRole("dialog", { name: "Change the currency to EUR?" })).toBeTruthy();
  });
});

describe("the workspace name form", () => {
  const rename = async (to: string) => {
    render(nameForm());
    await press("Edit");
    type("Workspace name", to);
    await press("Save");
  };

  it("keeps the typed name of a refused rename", async () => {
    await rename("Acme Studio");
    expect(alerts()).toEqual([said("rename the workspace")]);
    expect(value("Workspace name")).toBe("Acme Studio");
  });

  it("keeps it when the server answers with its own refusal", async () => {
    vi.mocked(renameWorkspaceAction).mockResolvedValue({ error: "Workspace name must be 1–80 characters." });
    await rename("   ");
    expect(alerts()).toEqual(["Workspace name must be 1–80 characters."]);
    expect(value("Workspace name")).toBe("   ");
  });

  it("starts again from the saved name after Cancel", async () => {
    await rename("Acme Studio");
    await press("Cancel");
    await press("Edit");
    expect(value("Workspace name")).toBe("Acme");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
