"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { STOP_GIVEN_UP_COOKIE } from "@/lib/stop-intent";
import { isUuid } from "@/server/catalog-common";
import { displayRefs } from "@/server/entry-refs";
import { createEntry, getRunning, startTimer, stopTimer, updateRunningTimer, type EntryResult, type EntryView } from "@/server/time-entries";
import { toConcernsWire, type Confirmable } from "./concerns-wire";
import { failure, type RunningTimer, type TimerActionResult, type TimerSnapshot } from "./timer-types";

const toRunning = (e: EntryView): RunningTimer => ({
  id: e.id,
  description: e.description,
  billable: e.billable,
  startedAt: e.startedAt.toISOString(),
  ...displayRefs(e),
});

const NOT_RUNNING = { ok: false, error: "This timer isn't running anymore.", code: "not_found" } as const;
const GIVEN_UP = { ok: false, error: "That Stop can't be applied anymore. The timer is still running.", code: "conflict" } as const;

const timerId = z.guid().nullable().default(null);
/** How long ago Stop was pressed. The bound is only sanity; what may end an entry is `startTimer`'s and `stopTimer`'s call. */
const sincePress = z.int().min(0).max(31_536_000_000);
const startRefs = z.strictObject({ expected: timerId, stopping: z.strictObject({ id: z.guid(), agoMs: sincePress }).nullable().default(null) });

function shape<T, U>(r: EntryResult<T>, map: (v: T) => U): TimerActionResult<U> {
  return r.ok ? { ok: true, value: map(r.value) } : failure(r);
}

/** The running timer a write just returned, read back with its project and tags. Gone when it was stopped in between. */
async function runningAfter(id: string): Promise<TimerActionResult<RunningTimer>> {
  const view = await getRunning();
  if (!view || view.id !== id) return NOT_RUNNING;
  return { ok: true, value: toRunning(view) };
}

export async function getTimerAction(): Promise<TimerSnapshot> {
  const running = await getRunning();
  return { running: running ? toRunning(running) : null, serverNow: new Date().toISOString() };
}

/**
 * `expectRunning`: the id of the timer this tab shows as running, or null. A mismatch is a conflict, not a switch.
 * `stopping`: a timer this tab told to stop and hasn't heard back about (see `startTimer`).
 */
export async function startTimerAction(
  input: { description: string; billable: boolean; projectId?: string | null; tagIds?: string[] },
  expectRunning: string | null,
  stopping?: { id: string; agoMs: number } | null,
): Promise<TimerActionResult<TimerSnapshot>> {
  const refs = startRefs.safeParse({ expected: expectRunning, stopping });
  if (!refs.success) return { ok: false, error: "Reload the page and try again.", code: "invalid" };
  const r = await startTimer(input, { expectRunning: refs.data.expected, stopping: refs.data.stopping });
  if (r.ok && r.value.previous) revalidatePath("/tracker");
  if (!r.ok) return failure(r);
  const running = await runningAfter(r.value.entry.id);
  return running.ok ? { ok: true, value: { running: running.value, serverNow: new Date().toISOString() } } : running;
}

/** Stops the timer with this id only. `agoMs`: how long ago Stop was pressed, when the entry ends then and not now. */
export async function stopTimerAction(id: string, agoMs?: number): Promise<TimerActionResult<{ durationSeconds: number | null; discarded: boolean }>> {
  const ago = sincePress.optional().safeParse(agoMs);
  if (!isUuid(id) || !ago.success) return NOT_RUNNING;
  // The browser gave up on this Stop (see stop-intent.ts): one that waited its turn until now must not end the timer.
  if ((await cookies()).get(STOP_GIVEN_UP_COOKIE)?.value === id) return GIVEN_UP;
  const r = await stopTimer({ id, agoMs: ago.data });
  revalidatePath("/tracker");
  return shape(r, (v) => ({ durationSeconds: v.entry.durationSeconds, discarded: v.discarded }));
}

export async function updateTimerAction(
  id: string,
  patch: { description?: string; billable?: boolean; projectId?: string | null; tagIds?: string[] },
): Promise<TimerActionResult<RunningTimer>> {
  if (!isUuid(id)) return NOT_RUNNING;
  const r = await updateRunningTimer(id, patch);
  return r.ok ? runningAfter(r.value.id) : failure(r);
}

/**
 * Moves the running timer's start. A start that moves over the caller's other entries comes back as `code: "confirm"`
 * (nothing saved) until `confirmed` is true.
 */
export async function updateTimerStartAction(id: string, startAt: string, confirmed: boolean): Promise<Confirmable<RunningTimer>> {
  if (!isUuid(id)) return NOT_RUNNING;
  const r = await updateRunningTimer(id, { startAt, confirmed });
  if (!r.ok && r.code === "confirm") return { ok: false, code: "confirm", error: r.error, concerns: toConcernsWire(r.concerns) };
  return r.ok ? runningAfter(r.value.id) : failure(r);
}

/**
 * Manual mode: adds a finished entry for the caller. Times are ISO strings with an offset; the server checks every field.
 * An overlap with the caller's entries or a start in the future comes back as `code: "confirm"` until `confirmed` is true.
 */
export async function createEntryAction(input: {
  description: string;
  billable: boolean;
  startAt: string;
  endAt: string;
  projectId?: string | null;
  tagIds?: string[];
  confirmed?: boolean;
}): Promise<Confirmable<{ durationSeconds: number }>> {
  const r = await createEntry(input);
  if (!r.ok && r.code === "confirm") return { ok: false, code: "confirm", error: r.error, concerns: toConcernsWire(r.concerns) };
  if (r.ok) revalidatePath("/tracker");
  return shape(r, (entry) => ({ durationSeconds: entry.durationSeconds ?? 0 }));
}
