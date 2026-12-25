// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const onRefused = vi.fn();
const dialogFor = (shown: Draft | null, timeZone = "UTC") =>
  createElement(FormatProvider, { prefs: { ...DEFAULT_PREFERENCES, timeZone } }, createElement(CreateEntryDialog, { draft: shown, timeZone, onClose, onRefused }));
let show!: (next: Draft | null) => void;

beforeEach(() => {
  onClose.mockClear();
  onRefused.mockClear();
  vi.mocked(createManualEntry).mockClear();
  vi.mocked(createManualEntry).mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  const { rerender } = render(dialogFor(draft));
  show = (next) => rerender(dialogFor(next));
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Typed with care" } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
function tryToLeave() {
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  fireEvent.click(button("Close"));
  fireEvent.click(button("Cancel"));
}
/** Cancel on a typed draft asks first (CLK-428): take "Discard". */
function cancelAndDiscard() {
  fireEvent.click(button("Cancel"));
  fireEvent.click(button("Discard"));
}

it("stays open while it saves, and a refusal shows with what was typed", async () => {
  fireEvent.click(button("Save"));
  await waitFor(() => expect(createManualEntry).toHaveBeenCalledOnce());
  tryToLeave();
  expect(onClose).not.toHaveBeenCalled();

  answer({ ok: false, error: "You can't track time on that project." });
  expect(await screen.findByText("You can't track time on that project.")).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>("Description").value).toBe("Typed with care");
  cancelAndDiscard();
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

const NO_ANSWER = "No answer yet. If you close this, the entry may still be saved.";
const later: Draft = { date: "2026-03-10", minute: null };

/** Saves, and lets `ms` go by without an answer. */
async function waitUnanswered(ms: number) {
  vi.useFakeTimers();
  fireEvent.click(button("Save"));
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

it("can be closed after ten seconds without an answer, and says that the entry may still be saved", async () => {
  await waitUnanswered(9_900);
  tryToLeave();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.queryByText(NO_ANSWER)).toBeNull();

  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(screen.getByRole("status").textContent).toBe(NO_ANSWER);
  expect(screen.getByLabelText<HTMLInputElement>("Description").value).toBe("Typed with care");
  for (const leave of [() => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }), () => fireEvent.click(button("Close")), () => fireEvent.click(button("Cancel"))]) {
    leave();
    fireEvent.click(button("Discard"));
    // `onClose` is a mock, so the dialog is still there: put the question away before the next way out.
    fireEvent.click(button("Keep editing"));
  }
  expect(onClose).toHaveBeenCalledTimes(3);
  expect(createManualEntry).toHaveBeenCalledOnce();
});

it("takes an answer after ten seconds like any other while it is still open", async () => {
  await waitUnanswered(12_000);
  await act(async () => answer({ ok: false, error: "You can't track time on that project." }));
  expect(screen.getByText("You can't track time on that project.")).toBeTruthy();
  expect(screen.queryByText(NO_ANSWER)).toBeNull();
  expect(onRefused).not.toHaveBeenCalled();
});

it.each<[string, Created, string | null]>([
  ["a success", { ok: true, seconds: 3600 }, null],
  ["a refusal", { ok: false, error: "You can't track time on that project." }, 'New entry "Typed with care": You can\'t track time on that project.'],
  ["a question", { ok: false, concerns: { future: true, overlap: null } }, 'New entry "Typed with care" wasn\'t saved: it overlaps another entry or starts in the future.'],
])("%s that comes after closing leaves the next dialog alone", async (_, result, notice) => {
  await waitUnanswered(10_000);
  const first = answer;
  cancelAndDiscard();
  show(null);
  show(later);
  onClose.mockClear();
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "The next one" } });
  fireEvent.click(button("Save"));
  await act(async () => first(result));

  // The next one is still saving: held, with its text, and closed by nobody.
  tryToLeave();
  expect(onClose.mock.calls.filter(([closed]) => closed !== draft)).toEqual([]);
  expect(button("Save").getAttribute("aria-busy")).toBe("true");
  expect(screen.getByLabelText<HTMLInputElement>("Description").value).toBe("The next one");
  expect(onRefused.mock.calls).toEqual(notice === null ? [] : [[notice]]);
});

describe("an entry in the future, on a day that isn't on screen", () => {
  const overlap = { count: 1, entries: [{ description: "Planned already", startedAt: new Date("2999-03-09T09:00:00Z"), endedAt: new Date("2999-03-09T10:00:00Z") }] };
  const asked = () => vi.mocked(createManualEntry).mock.calls.map(([entry]) => entry.confirmed);
  beforeEach(async () => {
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2999-03-09" } });
    fireEvent.click(button("Save"));
    await waitFor(() => expect(createManualEntry).toHaveBeenCalledOnce());
  });

  it("asks before it is saved over another entry", async () => {
    await act(async () => answer({ ok: false, concerns: { future: true, overlap } }));
    expect(screen.getByText("Planned already")).toBeTruthy();
    expect(asked()).toEqual([false]);
  });

  it("is saved without a question when it overlaps nothing: the form said that it starts in the future", async () => {
    await act(async () => answer({ ok: false, concerns: { future: true, overlap: null } }));
    expect(asked()).toEqual([false, true]);
    await act(async () => answer({ ok: true, seconds: 3600 }));
    expect(onClose).toHaveBeenCalledWith(draft);
  });
});

it("counts the hours that really pass on the day the clocks change", () => {
  cleanup();
  render(dialogFor({ date: "2026-03-09", minute: 90 }, "America/New_York"));
  const duration = () => screen.getByLabelText<HTMLInputElement>("Duration").value;
  fireEvent.change(screen.getByLabelText("End"), { target: { value: "03:30" } });
  expect(duration()).toBe("2:00:00");
  // At 02:00 on March 8 the clocks go to 03:00.
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-03-08" } });
  expect(duration()).toBe("1:00:00");
  fireEvent.change(screen.getByLabelText("End"), { target: { value: "04:30" } });
  expect(duration()).toBe("2:00:00");
});

describe("closing with something typed or changed", () => {
  const ways: [string, () => void][] = [
    ["Escape", () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })],
    ["the X", () => fireEvent.click(button("Close"))],
    ["Cancel", () => fireEvent.click(button("Cancel"))],
  ];
  const question = () => screen.queryByRole("group", { name: "Discard what you typed?" });
  const description = () => screen.getByLabelText<HTMLInputElement>("Description");

  it.each(ways)("asks on %s, keeps the text on Keep editing and closes on Discard", (_, leave) => {
    leave();
    expect(question()).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(button("Keep editing"));
    expect(question()).toBeNull();
    expect(description().value).toBe("Typed with care");
    leave();
    fireEvent.click(button("Discard"));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(ways)("closes at once on %s when nothing was touched", (_, leave) => {
    fireEvent.change(description(), { target: { value: "" } });
    leave();
    expect(question()).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(["Date", "Start", "End", "Duration"])("asks when only %s was changed", (label) => {
    fireEvent.change(description(), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(label), { target: { value: label === "Date" ? "2026-03-10" : "3:00" } });
    fireEvent.click(button("Cancel"));
    expect(question()).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks when only the billable mark was changed", () => {
    fireEvent.change(description(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /billable/i }));
    fireEvent.click(button("Cancel"));
    expect(question()).toBeTruthy();
  });

  it("returns to the draft, with the focus in the field last used, on Escape at the question", () => {
    const end = screen.getByLabelText<HTMLInputElement>("End");
    act(() => end.focus());
    fireEvent.keyDown(end, { key: "Escape" });
    expect(question()).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(question()).toBeNull();
    expect(description().value).toBe("Typed with care");
    expect(document.activeElement).toBe(end);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves the overlap question in place behind it", async () => {
    fireEvent.click(button("Save"));
    await waitFor(() => expect(createManualEntry).toHaveBeenCalledOnce());
    const overlap = { count: 1, entries: [{ description: "Planned already", startedAt: new Date("2026-03-09T09:00:00Z"), endedAt: new Date("2026-03-09T10:00:00Z") }] };
    await act(async () => answer({ ok: false, concerns: { future: false, overlap } }));
    fireEvent.click(button("Close"));
    expect(question()).toBeTruthy();
    expect(screen.queryByText("Planned already")).toBeNull();
    fireEvent.click(button("Keep editing"));
    expect(screen.getByText("Planned already")).toBeTruthy();
    expect(document.activeElement).toBe(button("Back to the times"));
  });
});
