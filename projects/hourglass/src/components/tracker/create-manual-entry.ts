import { createEntryAction } from "@/app/(app)/tracker/actions";
import { fromConcernsWire } from "@/app/(app)/tracker/concerns-wire";
import type { Concerns } from "@/lib/time";
import { call } from "./call-action";

export type NewManualEntry = { description: string; billable: boolean; startAt: Date; endAt: Date; project: { id: string } | null; tags: { id: string }[]; confirmed: boolean };

/** Saved, refused with a message, or not saved yet because the server wants a yes first (CLK-184). */
export type Created = { ok: true; seconds: number } | { ok: false; error: string } | { ok: false; concerns: Concerns };

export async function createManualEntry(entry: NewManualEntry): Promise<Created> {
  const r = await call(() =>
    createEntryAction({
      description: entry.description,
      billable: entry.billable,
      startAt: entry.startAt.toISOString(),
      endAt: entry.endAt.toISOString(),
      projectId: entry.project?.id ?? null,
      tagIds: entry.tags.map((t) => t.id),
      confirmed: entry.confirmed,
    }),
  );
  if (r.ok) return { ok: true, seconds: r.value.durationSeconds };
  return r.code === "confirm" ? { ok: false, concerns: fromConcernsWire(r.concerns) } : { ok: false, error: r.error };
}
