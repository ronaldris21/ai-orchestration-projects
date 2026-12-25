import "server-only";
// The signed-in user's own time entries in the current workspace, as a CSV file (CLK-405). This is personal data: the
// user and the workspace come from the session and from nowhere else, and no role widens what the file holds. The columns
// shared with the Detailed CSV read as they do there (a test compares the two): ISO dates and exact durations in the
// profile's time zone, whatever the display preferences.
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { timeEntries } from "@/db/schema";
import { MAX_EXPORT_ENTRIES, toCsv } from "@/lib/reports/csv";
import { createStamper, formatDuration, localDate } from "@/lib/time";
import { getContext } from "../context";
import { loadEntryViews, NEWEST_FIRST } from "../entry-refs";
import { finishedRow } from "../entry-row";

/** `name` holds the day for the user and nothing else: no workspace or user name. */
export type MyEntriesFile = { ok: true; name: string; csv: string } | { ok: false; error: string };

type Finished = NonNullable<ReturnType<typeof finishedRow>>;
type Stamp = (instant: Date) => string;

const COLUMNS: readonly (readonly [string, (entry: Finished, stamp: Stamp) => string])[] = [
  ["Date", (e, stamp) => stamp(e.startedAt).slice(0, 10)],
  ["Start", (e, stamp) => stamp(e.startedAt)],
  ["End", (e, stamp) => stamp(e.endedAt)],
  ["Client", (e) => e.project?.clientName ?? ""],
  ["Project", (e) => e.project?.name ?? ""],
  ["Description", (e) => e.description],
  ["Tags", (e) => e.tags.map((tag) => tag.name).join(";")],
  ["Billable", (e) => (e.billable ? "Yes" : "No")],
  ["Duration (h:mm:ss)", (e) => formatDuration(e.durationSeconds, "full")],
  ["Duration (decimal hours)", (e) => (e.durationSeconds / 3600).toFixed(6)],
];

const tooMany = (count: number) => {
  const [has, holds] = [count, MAX_EXPORT_ENTRIES].map((n) => n.toLocaleString("en-US"));
  return `You have ${has} time entries and one file holds up to ${holds}. Export them in shorter date ranges from Reports, Detailed.`;
};

export async function myEntriesCsv(): Promise<MyEntriesFile> {
  const me = await getContext();
  // A running timer has no end yet and is not in the file.
  const mine = and(eq(timeEntries.workspaceId, me.workspace.id), eq(timeEntries.userId, me.user.id), isNotNull(timeEntries.endedAt));
  const stamp = createStamper(me.user.timezone);

  return getDb().transaction(
    async (tx): Promise<MyEntriesFile> => {
      const [sums] = await tx.select({ count: sql<string>`count(*)` }).from(timeEntries).where(mine);
      const count = Number(sums?.count ?? 0);
      if (count > MAX_EXPORT_ENTRIES) return { ok: false, error: tooMany(count) };
      const entries = (await loadEntryViews(tx, mine, NEWEST_FIRST)).flatMap((row) => finishedRow(row) ?? []);
      const header = COLUMNS.map(([name]) => name);
      const rows = entries.map((entry) => COLUMNS.map(([, cell]) => cell(entry, stamp)));
      return { ok: true, name: `hourglass-my-time-entries-${localDate(new Date(), me.user.timezone)}.csv`, csv: toCsv([header, ...rows]) };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
