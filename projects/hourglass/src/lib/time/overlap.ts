/** A stored entry's time range: [startedAt, endedAt). */
export type Span = { startedAt: Date; endedAt: Date };

/** One stored entry that shares time with a range. A `running` one has no end: its `endedAt` is when the check ran. */
export type OverlapEntry = Span & { description: string; running?: boolean };

/** The entries a range overlaps: how many in all, and the first few by start. */
export type Overlap = { count: number; entries: OverlapEntry[] };

/** What a time write should ask about before saving. */
export type Concerns = { future: boolean; overlap: Overlap | null };

/** How many overlapping entries the question names before it says "and N more". */
export const OVERLAP_NAMED = 3;

/** Ranges are half-open, so an entry that ends where another starts shares no time with it. */
export function spansOverlap(a: Span, b: Span): boolean {
  return a.startedAt.getTime() < b.endedAt.getTime() && b.startedAt.getTime() < a.endedAt.getTime();
}

export function summarizeOverlap(range: Span, others: readonly OverlapEntry[]): Overlap | null {
  const hits = others.filter((o) => spansOverlap(range, o)).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.endedAt.getTime() - b.endedAt.getTime());
  if (hits.length === 0) return null;
  return { count: hits.length, entries: hits.slice(0, OVERLAP_NAMED) };
}

export function startsInFuture(start: Date, now: Date): boolean {
  return start.getTime() > now.getTime();
}

/** The question under an entry write: notes, then the overlapping entries (up to OVERLAP_NAMED), then how many more. */
export type ConcernText = { notes: string[]; entries: { description: string; range: string }[]; more: string | null };

export function describeConcerns({ future, overlap }: Concerns, span: (start: Date, end: Date, running?: boolean) => string): ConcernText {
  const notes = [...(future ? ["This entry is in the future"] : []), ...(overlap ? [`Overlaps ${overlap.count} ${overlap.count === 1 ? "entry" : "entries"}`] : [])];
  const entries = (overlap?.entries ?? []).map((e) => ({ description: e.description, range: span(e.startedAt, e.endedAt, e.running) }));
  const rest = overlap ? overlap.count - entries.length : 0;
  return { notes, entries, more: rest > 0 ? `and ${rest} more` : null };
}
