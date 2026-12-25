import { createEntryAction } from "@/app/(app)/tracker/actions";
import { fromConcernsWire } from "@/app/(app)/tracker/concerns-wire";
import type { Concerns } from "@/lib/time";

const NETWORK_ERROR = "Couldn't reach the server. Try again.";

export type NewManualEntry = { description: string; billable: boolean; startAt: Date; endAt: Date; project: { id: string } | null; tags: { id: string }[]; confirmed: boolean };

/** Saved, refused with a message, or not saved yet because the server wants a yes first (CLK-184). */
export type Created = { ok: true; seconds: number } | { ok: false; error: string } | { ok: false; concerns: Concerns };

/** The add that has no answer yet: its values, and the id every send of it carries (CLK-423). */
let unsettled: { of: string; id: string | undefined } | null = null;

/** A new id when the values differ from the unsettled add's. None where the browser can't make one (plain http). */
function idOf(entry: Omit<NewManualEntry, "confirmed">): string | undefined {
  const of = JSON.stringify([entry.description, entry.billable, entry.startAt, entry.endAt, entry.project?.id, entry.tags.map((t) => t.id)]);
  if (unsettled?.of !== of) unsettled = { of, id: crypto.randomUUID?.() };
  return unsettled.id;
}

/**
 * A question or no answer leaves the add unsettled, so the next send has the same id. Any other answer ends it, but only
 * that add: the slot can hold a later one by the time an earlier one is answered.
 */
function settle(r: Awaited<ReturnType<typeof createEntryAction>> | undefined, sent: string | undefined): void {
  if (r && (r.ok || r.code !== "confirm") && unsettled?.id === sent) unsettled = null;
}

export async function createManualEntry(entry: NewManualEntry): Promise<Created> {
  try {
    const id = idOf(entry);
    const r = await createEntryAction({
      id,
      description: entry.description,
      billable: entry.billable,
      startAt: entry.startAt.toISOString(),
      endAt: entry.endAt.toISOString(),
      projectId: entry.project?.id ?? null,
      tagIds: entry.tags.map((t) => t.id),
      confirmed: entry.confirmed,
    });
    settle(r, id);
    if (r?.ok) return { ok: true, seconds: r.value.durationSeconds };
    if (r?.code === "confirm") return { ok: false, concerns: fromConcernsWire(r.concerns) };
    return { ok: false, error: r?.error ?? NETWORK_ERROR };
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}
