// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { FormatProvider } from "@/lib/format/provider";
import { TimesheetCell } from "./timesheet-cell";

const server = vi.hoisted(() => ({ saveCellAction: vi.fn(), getTimerAction: vi.fn(), loadEntriesSince: vi.fn() }));
vi.mock("@/app/(app)/timesheet/actions", () => ({ saveCellAction: server.saveCellAction }));
vi.mock("@/app/(app)/tracker/actions", () => ({ getTimerAction: server.getTimerAction }));
vi.mock("@/app/(app)/tracker/entry-list-actions", () => ({ loadEntriesSince: server.loadEntriesSince }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a question that closes by itself (CLK-372)", () => {
  it("leaves the focus in the cell being typed in", async () => {
    vi.useFakeTimers();
    const startedAt = "2026-12-05T09:00:00.000Z";
    const running = { description: "Long run", startedAt, endedAt: "2026-12-05T10:00:00.000Z", running: true };
    server.saveCellAction.mockResolvedValue({ ok: false, code: "confirm", error: "Confirm this entry first.", concerns: { future: false, overlap: { count: 1, entries: [running] } } });
    server.getTimerAction.mockResolvedValueOnce({ running: { id: "t", description: "Long run", startedAt }, serverNow: startedAt }).mockResolvedValue({ running: null, serverNow: startedAt });
    server.loadEntriesSince.mockResolvedValue({ ok: true, value: { entries: [] } });
    const cell = createElement(TimesheetCell, { date: "2026-12-05", projectId: null, entries: [], label: "Monday", position: { row: 0, col: 0 }, onDeleted: vi.fn(), onKey: () => false });
    render(createElement(FormatProvider, { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } }, cell, createElement("input", { "aria-label": "Tuesday", "data-unsaved": true })));

    const monday = screen.getByRole("textbox", { name: "Monday" });
    await act(async () => void fireEvent.change(monday, { target: { value: "3" } }));
    await act(async () => void fireEvent.keyDown(monday, { key: "Enter" }));
    expect(screen.getByTestId("entry-confirm")).toBeTruthy();
    const tuesday = screen.getByRole("textbox", { name: "Tuesday" });
    await act(async () => tuesday.focus());

    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(screen.queryByTestId("entry-confirm")).toBeNull();
    expect(document.activeElement).toBe(tuesday);
  });
});
