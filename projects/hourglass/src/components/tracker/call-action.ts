import type { Confirmable } from "@/app/(app)/tracker/concerns-wire";
import type { CreateResult } from "@/app/(app)/tracker/picker-actions";
import type { TimerActionResult } from "@/app/(app)/tracker/timer-types";
import { failureReason } from "@/lib/action-failure";
import { shownWorkspace, workspaceFailure } from "@/lib/shown-workspace";

const NETWORK_ERROR = "Couldn't reach the server. Try again.";
export const STOPPED_ELSEWHERE = "This timer was already stopped, maybe in another tab.";
export const NOTHING_SAVED = "Under a second: nothing was saved.";

/**
 * Runs a server action and turns a thrown network error, an empty answer or a refusal over the page's workspace into a
 * failed result, so callers have one path.
 */
export async function call<T>(fn: () => Promise<TimerActionResult<T>>): Promise<TimerActionResult<T>>;
export async function call<T>(fn: () => Promise<Confirmable<T>>): Promise<Confirmable<T>>;
export async function call<T>(fn: () => Promise<CreateResult<T>>): Promise<CreateResult<T>>;
export async function call<T>(fn: () => Promise<Confirmable<T> | CreateResult<T>>): Promise<Confirmable<T> | CreateResult<T>> {
  const before = shownWorkspace();
  try {
    return (await fn()) ?? { ok: false, error: NETWORK_ERROR, code: "conflict" };
  } catch (error) {
    const refused = workspaceFailure(error, before);
    if (refused) return { ok: false, error: `That didn't go through: ${failureReason(refused)}`, code: "other_workspace" };
    return { ok: false, error: NETWORK_ERROR, code: "conflict" };
  }
}

/** Fired when something outside the timer bar starts or stops the running timer, so the bar reads it from the server at once. */
export const TIMER_CHANGED = "hourglass:timer-changed";
export const announceTimerChange = () => window.dispatchEvent(new Event(TIMER_CHANGED));
