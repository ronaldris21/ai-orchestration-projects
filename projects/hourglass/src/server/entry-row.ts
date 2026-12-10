import "server-only";
import type { EntryView as RowView } from "@/components/tracker/entry-row";
import { displayRefs, type EntryView } from "./entry-refs";

/** A finished entry as the tracker's rows show it, or null for a running timer. */
export function finishedRow(e: EntryView): RowView | null {
  if (e.endedAt === null || e.durationSeconds === null) return null;
  return {
    id: e.id,
    description: e.description,
    billable: e.billable,
    startedAt: e.startedAt,
    endedAt: e.endedAt,
    durationSeconds: e.durationSeconds,
    ...displayRefs(e),
  };
}
