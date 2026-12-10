import { createEntryAction } from "@/app/(app)/tracker/actions";
import type { ConcernsWire } from "@/app/(app)/tracker/create-entry-types";
import type { Concerns } from "@/lib/time";

const NETWORK_ERROR = "Couldn't reach the server. Try again.";

export type NewManualEntry = { description: string; billable: boolean; startAt: Date; endAt: Date; project: { id: string } | null; tags: { id: string }[]; confirmed: boolean };

/** Saved, refused with a message, or not saved yet because the server wants a yes first (CLK-184). */
export type Created = { ok: true; seconds: number } | { ok: false; error: string } | { ok: false; concerns: Concerns };

const toConcerns = ({ future, overlap }: ConcernsWire): Concerns => ({
  future,
  overlap: overlap && { count: overlap.count, from: new Date(overlap.from), to: new Date(overlap.to) },
});

export async function createManualEntry(entry: NewManualEntry): Promise<Created> {
  try {
    const r = await createEntryAction({
      description: entry.description,
      billable: entry.billable,
      startAt: entry.startAt.toISOString(),
      endAt: entry.endAt.toISOString(),
      projectId: entry.project?.id ?? null,
      tagIds: entry.tags.map((t) => t.id),
      confirmed: entry.confirmed,
    });
    if (r?.ok) return { ok: true, seconds: r.value.durationSeconds };
    if (r?.code === "confirm") return { ok: false, concerns: toConcerns(r.concerns) };
    return { ok: false, error: r?.error ?? NETWORK_ERROR };
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}
