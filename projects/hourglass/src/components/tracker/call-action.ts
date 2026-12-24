import type { Confirmable } from "@/app/(app)/tracker/concerns-wire";
import type { TimerActionResult } from "@/app/(app)/tracker/timer-types";

export const NETWORK_ERROR = "Couldn't reach the server. Try again.";
export const STOPPED_ELSEWHERE = "This timer was already stopped, maybe in another tab.";
export const NOTHING_SAVED = "Under a second: nothing was saved.";

/** Runs a server action and turns a thrown network error or an empty answer into a failed result, so callers have one path. */
export async function call<T>(fn: () => Promise<TimerActionResult<T>>): Promise<TimerActionResult<T>>;
export async function call<T>(fn: () => Promise<Confirmable<T>>): Promise<Confirmable<T>>;
export async function call<T>(fn: () => Promise<Confirmable<T>>): Promise<Confirmable<T>> {
  try {
    return (await fn()) ?? { ok: false, error: NETWORK_ERROR, code: "conflict" };
  } catch {
    return { ok: false, error: NETWORK_ERROR, code: "conflict" };
  }
}

/** Fired when something outside the timer bar starts or stops the running timer, so the bar reads it from the server at once. */
export const TIMER_CHANGED = "hourglass:timer-changed";
export const announceTimerChange = () => window.dispatchEvent(new Event(TIMER_CHANGED));
