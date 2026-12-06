"use server";

// Server actions for the timer bar (CLK-7). Thin wrappers over src/server/time-entries.ts: that module takes the
// caller from the session and validates every argument, so these only shape results for the client.
import { revalidatePath } from "next/cache";
import { getRunning, startTimer, stopTimer, updateEntry, type EntryResult, type TimeEntry } from "@/server/time-entries";
import type { RunningTimer, TimerActionResult, TimerSnapshot } from "./timer-types";

const toRunning = (e: TimeEntry): RunningTimer => ({
  id: e.id,
  description: e.description,
  billable: e.billable,
  startedAt: e.startedAt.toISOString(),
});

function shape<T, U>(r: EntryResult<T>, map: (v: T) => U): TimerActionResult<U> {
  if (r.ok) return { ok: true, value: map(r.value) };
  return { ok: false, error: r.error, code: r.code, field: r.fieldErrors ? Object.keys(r.fieldErrors)[0] : undefined };
}

/** The caller's running timer in the active workspace, with the server's clock so the client can correct for skew. */
export async function getTimerAction(): Promise<TimerSnapshot> {
  const running = await getRunning();
  return { running: running ? toRunning(running) : null, serverNow: new Date().toISOString() };
}

export async function startTimerAction(input: { description: string; billable: boolean }): Promise<TimerActionResult<TimerSnapshot>> {
  const r = await startTimer(input);
  if (r.ok) revalidatePath("/tracker"); // a timer running in another workspace was stopped: it joins that list
  return shape(r, (v) => ({ running: toRunning(v.entry), serverNow: new Date().toISOString() }));
}

export async function stopTimerAction(): Promise<TimerActionResult<{ durationSeconds: number | null; discarded: boolean }>> {
  const r = await stopTimer();
  revalidatePath("/tracker"); // also on "not found": another tab stopped it, and the list should show that entry
  return shape(r, (v) => ({ durationSeconds: v.entry.durationSeconds, discarded: v.discarded }));
}

/** Changes the running timer's description, billable flag or start. */
export async function updateTimerAction(
  id: string,
  patch: { description?: string; billable?: boolean; startAt?: string },
): Promise<TimerActionResult<RunningTimer>> {
  const r = await updateEntry(id, patch);
  if (r.ok && r.value.endedAt !== null) {
    revalidatePath("/tracker");
    return { ok: false, error: "This timer was already stopped.", code: "stopped" };
  }
  return shape(r, toRunning);
}
