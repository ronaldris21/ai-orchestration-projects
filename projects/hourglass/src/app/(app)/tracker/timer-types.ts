import type { ProjectRef, TagRef } from "@/components/tracker/picker-types";
import type { EntryResult } from "@/server/time-entries";

export type RunningTimer = { id: string; description: string; billable: boolean; startedAt: string; project: ProjectRef | null; tags: TagRef[] };

export type TimerSnapshot = { running: RunningTimer | null; serverNow: string };

/** `other_workspace`: refused over the workspace of the page (src/lib/shown-workspace.ts), so nothing was saved. */
export type TimerActionResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; code: "not_found" | "invalid" | "conflict" | "other_workspace"; field?: string };

type Failed = Extract<EntryResult<unknown>, { ok: false }>;

/** A failed server result as the browser gets it: the message, the code and the first field it names. */
export const failure = (r: Failed): TimerActionResult<never> => ({ ok: false, error: r.error, code: r.code, field: r.fieldErrors ? Object.keys(r.fieldErrors)[0] : undefined });
