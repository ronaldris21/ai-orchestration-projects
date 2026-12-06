"use server";

import { revalidatePath } from "next/cache";
import { createEntry, getRunning, startTimer, stopTimer, updateRunningTimer, type EntryResult, type TimeEntry } from "@/server/time-entries";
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

export async function getTimerAction(): Promise<TimerSnapshot> {
  const running = await getRunning();
  return { running: running ? toRunning(running) : null, serverNow: new Date().toISOString() };
}

/** `expectRunning`: the id of the timer this tab shows as running, or null. A mismatch is a conflict, not a switch. */
export async function startTimerAction(
  input: { description: string; billable: boolean },
  expectRunning: string | null,
): Promise<TimerActionResult<TimerSnapshot>> {
  const r = await startTimer(input, { expectRunning: typeof expectRunning === "string" ? expectRunning : null });
  if (r.ok && r.value.previous) revalidatePath("/tracker");
  return shape(r, (v) => ({ running: toRunning(v.entry), serverNow: new Date().toISOString() }));
}

/** Stops the timer with this id only. */
export async function stopTimerAction(id: string): Promise<TimerActionResult<{ durationSeconds: number | null; discarded: boolean }>> {
  const r = await stopTimer({ id: String(id) });
  revalidatePath("/tracker");
  return shape(r, (v) => ({ durationSeconds: v.entry.durationSeconds, discarded: v.discarded }));
}

export async function updateTimerAction(
  id: string,
  patch: { description?: string; billable?: boolean; startAt?: string },
): Promise<TimerActionResult<RunningTimer>> {
  return shape(await updateRunningTimer(id, patch), toRunning);
}

/** Manual mode: adds a finished entry for the caller. Times are ISO strings with an offset; the server checks every field. */
export async function createEntryAction(input: {
  description: string;
  billable: boolean;
  startAt: string;
  endAt: string;
}): Promise<TimerActionResult<{ durationSeconds: number }>> {
  const r = await createEntry(input);
  if (r.ok) revalidatePath("/tracker");
  return shape(r, (entry) => ({ durationSeconds: entry.durationSeconds ?? 0 }));
}
