"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { TagChange } from "@/components/tracker/picker-types";
import { findMyTimer } from "@/server/my-timer";
import { isUuid } from "@/server/catalog-common";
import { getSession } from "@/server/context";
import { displayRefs } from "@/server/entry-refs";
import { createEntry, getRunning, startTimer, updateRunningTimer, type EntryResult, type EntryView } from "@/server/time-entries";
import { sincePress } from "@/server/time-entry-input";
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

const timerId = z.guid().nullable().default(null);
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
 * Where the caller's own timer runs, after a Stop that did not find it. It asks for no workspace on purpose, so that a
 * page that shows another one than the session's gets an answer too.
 */
export async function findMyTimerAction(): ReturnType<typeof findMyTimer> {
  const session = await getSession();
  if (!session) redirect("/login");
  return findMyTimer(session);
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

export async function updateTimerAction(
  id: string,
  patch: { description?: string; billable?: boolean; projectId?: string | null; tags?: TagChange; over?: string[] },
): Promise<TimerActionResult<RunningTimer>> {
  if (!isUuid(id)) return NOT_RUNNING;
  const { over, ...change } = patch;
  const r = await updateRunningTimer(id, change, over);
  return r.ok ? runningAfter(r.value.id) : failure(r);
}

/**
 * Moves the running timer's start. A start that moves over the caller's other entries comes back as `code: "confirm"`
 * (nothing saved) until `confirmed` is true. `shownStart` is the start the editor showed; when the timer has another one, the
 * answer is a conflict with it (CLK-422).
 */
export async function updateTimerStartAction(id: string, startAt: string, confirmed: boolean, shownStart: Date): Promise<Confirmable<RunningTimer>> {
  if (!isUuid(id)) return NOT_RUNNING;
  const r = await updateRunningTimer(id, { startAt, confirmed, expected: { startAt: shownStart, endAt: null } });
  if (!r.ok && r.code === "confirm") return { ok: false, code: "confirm", error: r.error, concerns: toConcernsWire(r.concerns) };
  return r.ok ? runningAfter(r.value.id) : failure(r);
}

/**
 * Manual mode: adds a finished entry for the caller. Times are ISO strings with an offset; the server checks every field.
 * An overlap with the caller's entries or a start in the future comes back as `code: "confirm"` until `confirmed` is true.
 * A repeat of a stored add (its `id`, same times) answers with that entry; any other taken id is `code: "conflict"`.
 */
export async function createEntryAction(input: {
  /** The same for every send of one add (CLK-423). */
  id: string | undefined;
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
