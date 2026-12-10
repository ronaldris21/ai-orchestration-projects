import { formatInTimeZone } from "date-fns-tz";
import { localDate } from "./zone";

/** A stored entry's time range: [startedAt, endedAt). */
export type Span = { startedAt: Date; endedAt: Date };

/** The entries a new range overlaps: how many, and the earliest start and latest end among them. */
export type Overlap = { count: number; from: Date; to: Date };

/** What a manual add should ask about before saving. */
export type Concerns = { future: boolean; overlap: Overlap | null };

/** Ranges are half-open, so an entry that ends where another starts shares no time with it. */
export function spansOverlap(a: Span, b: Span): boolean {
  return a.startedAt.getTime() < b.endedAt.getTime() && b.startedAt.getTime() < a.endedAt.getTime();
}

export function summarizeOverlap(range: Span, others: readonly Span[]): Overlap | null {
  const hits = others.filter((o) => spansOverlap(range, o));
  if (hits.length === 0) return null;
  const starts = hits.map((o) => o.startedAt.getTime());
  const ends = hits.map((o) => o.endedAt.getTime());
  return { count: hits.length, from: new Date(Math.min(...starts)), to: new Date(Math.max(...ends)) };
}

export function startsInFuture(start: Date, now: Date): boolean {
  return start.getTime() > now.getTime();
}

function overlapLine({ count, from, to }: Overlap, timeZone: string): string {
  const sameDay = localDate(from, timeZone) === localDate(to, timeZone);
  const pattern = sameDay ? "h:mm a" : "MMM d, h:mm a";
  const span = `${formatInTimeZone(from, timeZone, pattern)} – ${formatInTimeZone(to, timeZone, pattern)}`;
  return `Overlaps ${count} ${count === 1 ? "entry" : "entries"}, ${span}`;
}

/** The lines of the question under the manual-entry bar, in the user's zone. Empty when there is nothing to ask. */
export function describeConcerns({ future, overlap }: Concerns, timeZone: string): string[] {
  return [...(future ? ["This entry is in the future"] : []), ...(overlap ? [overlapLine(overlap, timeZone)] : [])];
}
