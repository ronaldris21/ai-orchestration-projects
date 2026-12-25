// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createManualEntry, type Created } from "@/components/tracker/create-manual-entry";
import { FormatProvider } from "@/lib/format/provider";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import { CreateEntryDialog, type Draft } from "./create-entry-dialog";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/tracker/create-manual-entry", () => ({ createManualEntry: vi.fn() }));
// The pickers need the page's catalog and play no part here.
vi.mock("@/components/tracker/bar-pickers", () => ({ BarPickers: () => null }));

const draft: Draft = { date: "2026-03-09", minute: 9 * 60 };
let answer!: (result: Created) => void;
const onClose = vi.fn();

beforeEach(() => {
  onClose.mockClear();
  vi.mocked(createManualEntry).mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  render(createElement(FormatProvider, { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } }, createElement(CreateEntryDialog, { draft, entries: [], timeZone: "UTC", onClose })));
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Typed with care" } });
});
afterEach(cleanup);

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
function tryToLeave() {
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  fireEvent.click(button("Close"));
  fireEvent.click(button("Cancel"));
}

it("stays open while it saves, and a refusal shows with what was typed", async () => {
  fireEvent.click(button("Save"));
  await waitFor(() => expect(createManualEntry).toHaveBeenCalledOnce());
  tryToLeave();
  expect(onClose).not.toHaveBeenCalled();

  answer({ ok: false, error: "You can't track time on that project." });
  expect(await screen.findByText("You can't track time on that project.")).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>("Description").value).toBe("Typed with care");
  fireEvent.click(button("Cancel"));
  expect(onClose).toHaveBeenCalledOnce();
});

it("closes the draft it saved, and names it, so that no later one closes with it", async () => {
  fireEvent.click(button("Save"));
  await waitFor(() => expect(createManualEntry).toHaveBeenCalledOnce());
  tryToLeave();
  answer({ ok: true, seconds: 3600 });
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onClose).toHaveBeenCalledWith(draft);
});
