import { createEntryAction } from "@/app/(app)/tracker/actions";
import { fromConcernsWire } from "@/app/(app)/tracker/concerns-wire";
import type { Concerns } from "@/lib/time";

const NETWORK_ERROR = "Couldn't reach the server. Try again.";

export type NewManualEntry = { description: string; billable: boolean; startAt: Date; endAt: Date; project: { id: string } | null; tags: { id: string }[]; confirmed: boolean };

/** Saved, refused with a message, or not saved yet because the server wants a yes first (CLK-184). */
export type Created = { ok: true; id: string; seconds: number } | { ok: false; error: string } | { ok: false; concerns: Concerns };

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
    if (r?.ok) return { ok: true, id: r.value.id, seconds: r.value.durationSeconds };
    if (r?.code === "confirm") return { ok: false, concerns: fromConcernsWire(r.concerns) };
    return { ok: false, error: r?.error ?? NETWORK_ERROR };
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}
