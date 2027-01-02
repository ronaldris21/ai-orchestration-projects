// @vitest-environment jsdom
// CLK-341: one form for the rates of a workspace, a project and a person. What it says differs with who it is for.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeRateAction, setRateAction } from "@/app/(app)/settings/actions";
import type { RateRow, RateView } from "@/server/rate-view";
import type { RateScope } from "@/server/rates";
import { RateEditor } from "./rate-editor";

vi.mock("@/app/(app)/settings/actions", () => ({ setRateAction: vi.fn(), removeRateAction: vi.fn() }));

const PAST = "A past date changes amounts for time already tracked, so they may differ from reports you have sent.";
const row = (id: number, value: string, date: string | null, when: string): RateRow => {
  const amount = value && `${value} USD per hour`;
  return { id, value, amount, date, label: `${amount || "No rate"}, ${when}` };
};
const june = row(2, "60.00", "2026-06-01", "from Jun 1, 2026");
const older = row(1, "50.00", null, "until May 31, 2026");
const olderEmpty = row(1, "", null, "until May 31, 2026");

const view = (rates: RateRow[], more: Partial<RateView> = {}): RateView => ({ currency: "USD", today: "2026-12-24", hasRates: true, kept: [], rates, ...more });
const show = (scope: RateScope, shown: RateView, onChanged?: (view: RateView) => void) => render(createElement(RateEditor, { scope, view: shown, onChanged }));
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));
const question = () => screen.getByRole("dialog", { name: "Remove this rate?" }).textContent;
const pageText = () => document.body.textContent;

const PROJECT: RateScope = { projectId: "4b1f6d0e-5a53-4a52-9a43-0c1b7f0e9d11" };
const PERSON: RateScope = { userId: "priya" };

beforeEach(() => {
  vi.mocked(setRateAction).mockReset();
  vi.mocked(removeRateAction).mockReset();
});
afterEach(cleanup);

describe.each([
  {
    who: "the workspace",
    scope: null,
    label: "Default hourly rate (USD)",
    empty: "No rates yet. Add one to put an amount on billable time.",
    emptyKept: "No rates in USD yet. Add one to put an amount on billable time.",
    removed: "Time in this period will then have no rate.",
  },
  {
    who: "a project",
    scope: PROJECT,
    label: "Hourly rate (USD)",
    empty: "No rate of its own. Time uses the person's rate, or the workspace rate.",
    emptyKept: "No rate of its own. Time uses the person's rate, or the workspace rate.",
    removed: "Time in this period will then use the person's rate, or the workspace rate.",
  },
  {
    who: "a person",
    scope: PERSON,
    label: "Hourly rate (USD)",
    empty: "No rate of their own. Time uses the workspace rate.",
    emptyKept: "No rate of their own. Time uses the workspace rate.",
    removed: "Time in this period will then use the workspace rate.",
  },
])("the rates of $who", ({ scope, label, empty, emptyKept, removed }) => {
  it("names the field, and says what applies without a rate", () => {
    show(scope, view([]));
    expect(screen.getByLabelText(label)).toBeTruthy();
    expect(screen.getByText(empty)).toBeTruthy();
  });

  it("says the same once the currency changed, and names the currencies kept only for the workspace", () => {
    show(scope, view([], { kept: ["EUR"] }));
    expect(screen.getByText(emptyKept)).toBeTruthy();
    expect(pageText()?.includes("Rates in EUR are kept")).toBe(scope === null);
  });

  it.each([
    ["no older rate", [june]],
    ["an older empty rate", [june, olderEmpty]],
  ])("says in the Remove question what applies next, with %s", async (_what, rates) => {
    show(scope, view(rates));
    await press(`Remove ${june.label}`);
    expect(question()).toContain(`${june.label}. ${removed} Your other rates stay the same. ${PAST}`);
  });

  it("names the older rate in the Remove question when there is one", async () => {
    show(scope, view([june, older]));
    await press(`Remove ${june.label}`);
    expect(question()).toContain(`Time in this period will then use 50.00 USD per hour. Your other rates stay the same. ${PAST}`);
  });

  it("warns about past amounts whatever the start is, and on Change", async () => {
    show(scope, view([june, older]));
    expect(pageText()).toContain(PAST);
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: "beginning" } });
    expect(pageText()).toContain(PAST);
    await press(`Change ${june.label}`);
    expect(pageText()).toContain(`You're changing the rate ${june.label}.`);
    expect(pageText()).toContain(PAST);
  });

  it("saves and removes for that scope, and hands on the view it gets back", async () => {
    const [onChanged, next] = [vi.fn(), view([june])];
    vi.mocked(setRateAction).mockResolvedValue({ ok: true, view: next });
    vi.mocked(removeRateAction).mockResolvedValue({ ok: true, view: next });
    show(scope, view([june, older]), onChanged);

    await press("Save rate");
    expect(setRateAction).toHaveBeenCalledExactlyOnceWith(scope, expect.any(FormData));
    expect(onChanged.mock.calls).toEqual([[next]]);

    await press(`Remove ${june.label}`);
    await press("Remove rate");
    expect(removeRateAction).toHaveBeenCalledExactlyOnceWith(scope, june.id);
    expect(onChanged.mock.calls).toEqual([[next], [next]]);
  });

  it("keeps what was typed and hands on nothing when the save is refused", async () => {
    const onChanged = vi.fn();
    vi.mocked(setRateAction).mockResolvedValue({ ok: false, code: "conflict", error: "This rate was changed. Reload." });
    show(scope, view([june]), onChanged);
    fireEvent.change(screen.getByLabelText(label), { target: { value: "75" } });
    await press("Save rate");
    expect(screen.getByRole("alert").textContent).toBe("This rate was changed. Reload.");
    expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe("75");
    expect(onChanged).not.toHaveBeenCalled();
  });
});
