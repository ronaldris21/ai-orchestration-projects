// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { FormatProvider } from "@/lib/format/provider";
import type { OverlapEntry } from "@/lib/time/overlap";
import { EntryConfirm } from "./entry-confirm";

const server = vi.hoisted(() => ({ getTimerAction: vi.fn(), loadEntriesSince: vi.fn() }));
vi.mock("@/app/(app)/tracker/actions", () => ({ getTimerAction: server.getTimerAction }));
vi.mock("@/app/(app)/tracker/entry-list-actions", () => ({ loadEntriesSince: server.loadEntriesSince }));

const at = (clock: string, day = "05") => new Date(`2026-12-${day}T${clock}:00Z`);
const asked: OverlapEntry = { description: "Long run", startedAt: at("09:00"), endedAt: at("10:00"), running: true };

const runningSince = (startedAt: Date, description = "Long run", id = "t") => ({ running: { id, description, startedAt: startedAt.toISOString() }, serverNow: at("10:00").toISOString() });
const idle = { running: null, serverNow: at("10:30").toISOString() };
const listed = (...entries: { id: string; description: string; startedAt: Date; endedAt: Date }[]) => ({ ok: true, value: { entries } });
const stopped = (startedAt: Date, id = "t") => ({ id, description: "Long run", startedAt, endedAt: at("10:30") });

const onFix = vi.fn();
const line = () => screen.getByTestId("entry-confirm-overlap").textContent;
const tick = () => act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));

async function show() {
  const concerns = { future: false, overlap: { count: 1, entries: [asked] } };
  const question = createElement(EntryConfirm, { concerns, onFix, onConfirm: vi.fn(), disabled: false, confirmLabel: "Save anyway" });
  await act(async () => void render(createElement(FormatProvider, { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } }, question)));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the overlap question over a running timer (CLK-372)", () => {
  it("follows a new start and description, then shows the end, and stops reading", async () => {
    server.getTimerAction.mockResolvedValue(runningSince(asked.startedAt));
    await show();
    expect(line()).toBe("Long run9:00 AM – now");

    server.getTimerAction.mockResolvedValue(runningSince(at("08:00"), "Renamed"));
    await tick();
    expect(line()).toBe("Renamed8:00 AM – now");

    server.getTimerAction.mockResolvedValue(idle);
    server.loadEntriesSince.mockResolvedValue(listed(stopped(at("08:00"))));
    await tick();
    expect(line()).toBe("Long run8:00 AM – 10:30 AM");
    await tick();
    expect(server.getTimerAction).toHaveBeenCalledTimes(3);
  });

  it("shows the end of a timer that stopped before the first read, also when another one runs by then", async () => {
    server.getTimerAction.mockResolvedValue(runningSince(at("10:31"), "Next", "u"));
    server.loadEntriesSince.mockResolvedValue(listed(stopped(asked.startedAt)));
    await show();
    expect(line()).toBe("Long run9:00 AM – 10:30 AM");
  });

  it("reads again after a read that failed", async () => {
    server.getTimerAction.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(idle);
    server.loadEntriesSince.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(listed(stopped(asked.startedAt)));
    await show();
    await tick();
    await tick();
    expect(line()).toBe("Long run9:00 AM – 10:30 AM");
  });

  it("closes when the timer it followed is gone", async () => {
    server.getTimerAction.mockResolvedValueOnce(runningSince(asked.startedAt)).mockResolvedValue(idle);
    server.loadEntriesSince.mockResolvedValue(listed());
    await show();
    expect(onFix).not.toHaveBeenCalled();
    await tick();
    expect(onFix).toHaveBeenCalledOnce();
  });

  it("leaves a teammate's running entry as asked: it is not the caller's to read", async () => {
    server.getTimerAction.mockResolvedValue(idle);
    server.loadEntriesSince.mockResolvedValue(listed());
    await show();
    await tick();
    expect(line()).toBe("Long run9:00 AM – now");
    expect(onFix).not.toHaveBeenCalled();
    expect(server.getTimerAction).toHaveBeenCalledOnce();
  });
});
