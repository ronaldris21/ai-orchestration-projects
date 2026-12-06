export type RunningTimer = { id: string; description: string; billable: boolean; startedAt: string };

export type TimerSnapshot = { running: RunningTimer | null; serverNow: string };

export type TimerActionResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; code: "not_found" | "invalid" | "conflict" | "stopped"; field?: string };
