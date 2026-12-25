import "server-only";
// The signed-in user's own time entries in the current workspace, as a CSV file (CLK-405). This is personal data: the
// user and the workspace come from the session and from nowhere else, and no role widens what the file holds. The columns
// shared with the Detailed CSV read as they do there (a test compares the two): ISO dates and exact durations in the
// profile's time zone, whatever the display preferences.
import { and, eq, isNotNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { timeEntries } from "@/db/schema";
import { MAX_EXPORT_ENTRIES, toCsv } from "@/lib/reports/csv";
import { createStamper, formatDuration, localDate } from "@/lib/time";
import { getContext, type Context } from "../context";
import { loadEntryViews, NEWEST_FIRST, type Executor } from "../entry-refs";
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

/**
 * The most bytes of text one file takes: descriptions and the names of projects, clients and tags. The file is built in
 * memory. Measured in a 768m container (a 432 MB heap): at 25 MB the server process still ended on a second file, and at
 * 10 MB, one file at a time, it stayed up (peak 485 MB). 10 MB is 200 bytes on each of 50,000 entries.
 */
const MAX_EXPORT_TEXT_BYTES = 10_000_000;

/** What one entry adds to that. Its names come from subqueries, so an entry is counted once. */
const ENTRY_TEXT_BYTES = sql`octet_length(${timeEntries.description})
  + coalesce((select octet_length(p.name) + coalesce(octet_length(c.name), 0) from projects p
      left join clients c on c.workspace_id = p.workspace_id and c.id = p.client_id
      where p.id = ${timeEntries.projectId} and p.workspace_id = ${timeEntries.workspaceId}), 0)
  + coalesce((select sum(octet_length(t.name)) from time_entry_tags l join tags t on t.workspace_id = l.workspace_id and t.id = l.tag_id
      where l.time_entry_id = ${timeEntries.id} and l.workspace_id = ${timeEntries.workspaceId}), 0)`;

/**
 * The most tags one file takes, counting each entry's own. A loaded tag costs far more memory than its name has bytes:
 * 2.5 million of them alone took 319 MB of that heap. Ten on every entry of the fullest file is 73 MB.
 */
const MAX_EXPORT_TAGS = 10 * MAX_EXPORT_ENTRIES;

const ENTRY_TAGS = sql`(select count(*) from time_entry_tags l where l.time_entry_id = ${timeEntries.id} and l.workspace_id = ${timeEntries.workspaceId})`;

const SHORTER = "Export them in shorter date ranges from Reports, Detailed.";

const tooMany = (count: number) => {
  const [has, holds] = [count, MAX_EXPORT_ENTRIES].map((n) => n.toLocaleString("en-US"));
  return `You have ${has} time entries and one file holds up to ${holds}. ${SHORTER}`;
};
const TOO_MUCH_TEXT = `Your time entries hold more than ${MAX_EXPORT_TEXT_BYTES / 1_000_000} MB of text, the most one file takes. ${SHORTER}`;

/** Why these rows can't be one file, or null. Counted and measured in the database, before a row is read. */
async function tooBig(ex: Executor, where: SQL | undefined): Promise<string | null> {
  const [sums] = await ex
    .select({ count: sql<string>`count(*)`, bytes: sql<string>`coalesce(sum(${ENTRY_TEXT_BYTES}), 0)::bigint`, tags: sql<string>`coalesce(sum(${ENTRY_TAGS}), 0)::bigint` })
    .from(timeEntries)
    .where(where);
  const count = Number(sums?.count ?? 0);
  if (count > MAX_EXPORT_ENTRIES) return tooMany(count);
  if (Number(sums?.tags ?? 0) > MAX_EXPORT_TAGS) {
    return `Your time entries carry more than ${MAX_EXPORT_TAGS.toLocaleString("en-US")} tags in all, the most one file takes. ${SHORTER}`;
  }
  return Number(sums?.bytes ?? 0) > MAX_EXPORT_TEXT_BYTES ? TOO_MUCH_TEXT : null;
}

/**
 * Files being made at once, by everyone together: in that container two at the limits ended the server process. A press
 * that finds one being made is refused, not queued, so it holds nothing while it waits.
 */
const MAX_FILES_AT_ONCE = 1;
let making = 0;

export async function myEntriesCsv(): Promise<MyEntriesFile> {
  const me = await getContext();
  if (making >= MAX_FILES_AT_ONCE) return { ok: false, error: "Another file is being made right now. Try again in a moment." };
  making += 1;
  try {
    return await writeFile(me);
  } finally {
    making -= 1;
  }
}

function writeFile(me: Context): Promise<MyEntriesFile> {
  // A running timer has no end yet and is not in the file.
  const mine = and(eq(timeEntries.workspaceId, me.workspace.id), eq(timeEntries.userId, me.user.id), isNotNull(timeEntries.endedAt));
  const stamp = createStamper(me.user.timezone);

  return getDb().transaction(
    async (tx): Promise<MyEntriesFile> => {
      const refusal = await tooBig(tx, mine);
      if (refusal) return { ok: false, error: refusal };
      const entries = (await loadEntryViews(tx, mine, NEWEST_FIRST)).flatMap((row) => finishedRow(row) ?? []);
      const header = COLUMNS.map(([name]) => name);
      const rows = entries.map((entry) => COLUMNS.map(([, cell]) => cell(entry, stamp)));
      return { ok: true, name: `hourglass-my-time-entries-${localDate(new Date(), me.user.timezone)}.csv`, csv: toCsv([header, ...rows]) };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
