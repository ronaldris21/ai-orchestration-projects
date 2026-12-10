import "server-only";
// What a new manual entry should be confirmed for (CLK-184): overlapping the caller's own entries, or starting after now.
// An overlap is allowed once confirmed (two clients billed in parallel happens), so this asks and never refuses.
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { timeEntries } from "@/db/schema";
import { MAX_ENTRY_SECONDS } from "./time-entry-input";
import { type Concerns, type Span, startsInFuture, summarizeOverlap } from "@/lib/time";
import type { Executor } from "./entry-refs";

/**
 * The caller's own entries in the caller's workspace that share time with `range`, and whether it starts after `now`.
 * One query on time_entries_workspace_user_started_idx: it reads started_at < range end, and no entry is longer than
 * MAX_ENTRY_SECONDS, so started_at > range start - MAX_ENTRY_SECONDS closes the scan from below. A running timer counts
 * as ending at `now`.
 */
export async function findConcerns(ex: Executor, me: { userId: string; workspaceId: string }, range: Span, now: Date): Promise<Concerns> {
  const until = sql`coalesce(${timeEntries.endedAt}, ${now.toISOString()}::timestamptz)`;
  const rows = await ex
    .select({ startedAt: timeEntries.startedAt, endedAt: until.mapWith(timeEntries.endedAt) })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.workspaceId, me.workspaceId),
        eq(timeEntries.userId, me.userId),
        lt(timeEntries.startedAt, range.endedAt),
        gt(timeEntries.startedAt, new Date(range.startedAt.getTime() - MAX_ENTRY_SECONDS * 1000)),
        sql`${until} > ${range.startedAt.toISOString()}::timestamptz`,
      ),
    );
  const spans = rows.flatMap((r) => (r.endedAt ? [{ startedAt: r.startedAt, endedAt: r.endedAt }] : []));
  return { future: startsInFuture(range.startedAt, now), overlap: summarizeOverlap(range, spans) };
}
