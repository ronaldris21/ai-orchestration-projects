/** The running timer as the client sees it. `startedAt` is an ISO instant from the database clock. */
export type RunningTimer = { id: string; description: string; billable: boolean; startedAt: string };

/** What the server says is running right now, and its clock at that moment (for skew correction). */
export type TimerSnapshot = { running: RunningTimer | null; serverNow: string };

/**
 * `code` "not_found" means there is no such running timer (another tab stopped it). `field` names the input the server
 * rejected (e.g. "startAt"), so the bar can show the message next to it.
 */
export type TimerActionResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; code: "not_found" | "invalid" | "conflict" | "stopped"; field?: string };
