import type { ProjectRef, TagRef } from "@/components/tracker/picker-types";
import type { EntryResult, ShownTimes } from "@/server/time-entries";

export type RunningTimer = { id: string; description: string; billable: boolean; startedAt: string; project: ProjectRef | null; tags: TagRef[] };

export type TimerSnapshot = { running: RunningTimer | null; serverNow: string };

/**
 * `other_workspace`: nothing was saved. The write was refused over the workspace of the page (src/lib/shown-workspace.ts),
 * or a Stop found no timer here because it runs, or may run, in another one.
 * `current`: the times the entry has now, when a change of times was refused because they were not the ones shown.
 * `description`: the one the entry has now, when a description was refused over it (CLK-483).
 */
export type TimerActionResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; code: "not_found" | "invalid" | "conflict" | "other_workspace"; field?: string; current?: ShownTimes; description?: string };

type Failed = Extract<EntryResult<unknown>, { ok: false }>;

/** A failed server result as the browser gets it: the message, the code and the first field it names. */
export const failure = (r: Failed): TimerActionResult<never> => ({ ok: false, error: r.error, code: r.code, field: r.fieldErrors ? Object.keys(r.fieldErrors)[0] : undefined, current: r.current, description: r.description });
