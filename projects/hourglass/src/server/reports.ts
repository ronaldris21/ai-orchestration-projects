import "server-only";
// Reports (owner: CLK-15; every report query lives here). The caller comes from getContext(), never from the input:
// - A member's report holds only their own entries; owners and admins see the whole workspace.
// - Every query is filtered by workspace_id, and the sums run in SQL (group by) over time_entries_workspace_started_idx.
// - An entry is in the range by its start, in the caller's time zone (the rule the tracker uses). A running timer has no
//   duration yet and is left out.
// - Durations are integer seconds, so groups add up to the total exactly. Tag rows are the exception: an entry counts in
//   each of its tags, so totals and the groups above a tag level are summed without the tag join.
import { and, eq, gte, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { clients, projects, tags, timeEntries, timeEntryTags, user } from "@/db/schema";
import { weekStartsOn } from "@/lib/format";
import { chartBuckets, type ChartBucket, type ChartUnit } from "@/lib/reports/chart";
import { GROUPS, isCivilDate, SUB_GROUPS, type Group, type SubGroup } from "@/lib/reports/summary-url";
import { addDays, startOfLocalDay } from "@/lib/time";
import { getContext, type Context } from "./context";
import { canManageTeam } from "./roles";

export type SummaryChild = { key: string | null; label: string; color: string | null; secondary: string | null; seconds: number; billableSeconds: number };
export type SummaryGroup = SummaryChild & { children: SummaryChild[] };
export type SummaryReport = { totalSeconds: number; billableSeconds: number; groups: SummaryGroup[] };
export type SummaryBucket = ChartBucket & { seconds: number; billableSeconds: number };
export type SummaryChart = { unit: ChartUnit; buckets: SummaryBucket[] };
export type ReportResult<T> = { ok: true; value: T } | { ok: false; error: string };

export const MISSING_LABELS = {
  project: "(No project)",
  client: "(No client)",
  user: "(Unknown user)",
  tag: "(No tag)",
  description: "(No description)",
} as const;

const NO_COLOR = sql<string | null>`null::text`;
type DimensionSql = { key: SQL<string | null>; label: SQL<string | null>; color: SQL<string | null>; secondary: SQL<string | null> };
const NO_DIMENSION: DimensionSql = { key: NO_COLOR, label: NO_COLOR, color: NO_COLOR, secondary: NO_COLOR };
const DIMENSIONS = {
  project: {
    key: sql<string | null>`${timeEntries.projectId}::text`,
    label: sql<string | null>`${projects.name}`,
    color: sql<string | null>`${projects.color}`,
    secondary: sql<string | null>`${clients.name}`,
  },
  client: { ...NO_DIMENSION, key: sql<string | null>`${projects.clientId}::text`, label: sql<string | null>`${clients.name}` },
  user: { ...NO_DIMENSION, key: sql<string | null>`${timeEntries.userId}`, label: sql<string | null>`${user.name}` },
  tag: { ...NO_DIMENSION, key: sql<string | null>`${tags.id}::text`, label: sql<string | null>`${tags.name}` },
  description: {
    ...NO_DIMENSION,
    key: sql<string | null>`nullif(${timeEntries.description}, '')`,
    label: sql<string | null>`nullif(${timeEntries.description}, '')`,
  },
} satisfies Record<SubGroup, DimensionSql>;

const rangeInput = z.object({
  from: z.string().refine(isCivilDate, "Start date is not a valid date."),
  to: z.string().refine(isCivilDate, "End date is not a valid date."),
});
const inOrder = (v: { from: string; to: string }) => v.from <= v.to;
const OUT_OF_ORDER = "The start date must not be after the end date.";

const chartInput = rangeInput.refine(inOrder, OUT_OF_ORDER);
const summaryInput = rangeInput
  .extend({ group: z.enum(GROUPS), sub: z.enum(SUB_GROUPS).nullable() })
  .refine(inOrder, OUT_OF_ORDER)
  .refine((v) => v.sub !== v.group, "The second level must differ from the first.");

export type SummaryInput = { from: string; to: string; group: Group; sub: SubGroup | null };

type Level = { key: string | null; label: string | null; color: string | null; secondary: string | null };
type Row = { g: Level; s: Level; seconds: string; billable: string };

function byDuration(a: SummaryChild, b: SummaryChild): number {
  return (
    b.seconds - a.seconds ||
    a.label.localeCompare(b.label) ||
    (a.secondary ?? "").localeCompare(b.secondary ?? "") ||
    (a.key ?? "").localeCompare(b.key ?? "")
  );
}

function toChild({ key, label, color, secondary }: Level, dimension: SubGroup, seconds: number, billableSeconds: number): SummaryChild {
  const clientLine = dimension === "project" && key !== null ? (secondary ?? MISSING_LABELS.client) : null;
  return { key, label: label ?? MISSING_LABELS[dimension], color, secondary: clientLine, seconds, billableSeconds };
}

/** `exact` holds rows summed without a tag join at or above the group level: the real totals, and the real group sums. */
function assemble(rows: Row[], exact: Row[], group: Group, sub: SubGroup | null): SummaryReport {
  const groups = new Map<string, SummaryGroup>();
  for (const r of rows) {
    const seconds = Number(r.seconds);
    const billableSeconds = Number(r.billable);
    const id = r.g.key ?? "";
    const grp = groups.get(id) ?? { ...toChild(r.g, group, 0, 0), children: [] };
    groups.set(id, grp);
    grp.seconds += seconds;
    grp.billableSeconds += billableSeconds;
    if (sub) {
      const child = toChild(r.s, sub, seconds, billableSeconds);
      grp.children.push(group === "client" ? { ...child, secondary: null } : child);
    }
  }
  if (sub === "tag") {
    for (const r of exact) Object.assign(groups.get(r.g.key ?? "")!, { seconds: Number(r.seconds), billableSeconds: Number(r.billable) });
  }
  const sorted = [...groups.values()].sort(byDuration);
  for (const grp of sorted) grp.children.sort(byDuration);
  return {
    totalSeconds: exact.reduce((n, r) => n + Number(r.seconds), 0),
    billableSeconds: exact.reduce((n, r) => n + Number(r.billable), 0),
    groups: sorted,
  };
}

/** The finished entries the caller may see that start in the range, in the caller's time zone. */
function entriesInRange(me: Context, from: string, to: string) {
  return and(
    eq(timeEntries.workspaceId, me.workspace.id),
    canManageTeam(me.role) ? undefined : eq(timeEntries.userId, me.user.id),
    gte(timeEntries.startedAt, startOfLocalDay(from, me.user.timezone)),
    lt(timeEntries.startedAt, startOfLocalDay(addDays(to, 1), me.user.timezone)),
    isNotNull(timeEntries.endedAt),
  );
}

const SECONDS = sql<string>`coalesce(sum(${timeEntries.durationSeconds}), 0)::bigint`;
const BILLABLE = sql<string>`coalesce(sum(${timeEntries.durationSeconds}) filter (where ${timeEntries.billable}), 0)::bigint`;

type Reader = Pick<ReturnType<typeof getDb>, "select">;

async function sumRows(db: Reader, where: SQL | undefined, group: SubGroup | null, sub: SubGroup | null): Promise<Row[]> {
  const g = group ? DIMENSIONS[group] : NO_DIMENSION;
  const s = sub ? DIMENSIONS[sub] : NO_DIMENSION;
  let query = db
    .select({
      gKey: g.key,
      gLabel: g.label,
      gColor: g.color,
      gSecondary: g.secondary,
      sKey: s.key,
      sLabel: s.label,
      sColor: s.color,
      sSecondary: s.secondary,
      seconds: SECONDS,
      billable: BILLABLE,
    })
    .from(timeEntries)
    .leftJoin(projects, and(eq(projects.workspaceId, timeEntries.workspaceId), eq(projects.id, timeEntries.projectId)))
    .leftJoin(clients, and(eq(clients.workspaceId, projects.workspaceId), eq(clients.id, projects.clientId)))
    .innerJoin(user, eq(user.id, timeEntries.userId))
    .$dynamic();
  if (group === "tag" || sub === "tag") {
    query = query
      .leftJoin(timeEntryTags, and(eq(timeEntryTags.workspaceId, timeEntries.workspaceId), eq(timeEntryTags.timeEntryId, timeEntries.id)))
      .leftJoin(tags, and(eq(tags.workspaceId, timeEntryTags.workspaceId), eq(tags.id, timeEntryTags.tagId)));
  }
  const flat = await query.where(where).groupBy(sql.raw(sub ? "1, 2, 3, 4, 5, 6, 7, 8" : "1, 2, 3, 4"));
  return flat.map((r) => ({
    g: { key: r.gKey, label: r.gLabel, color: r.gColor, secondary: r.gSecondary },
    s: { key: r.sKey, label: r.sLabel, color: r.sColor, secondary: r.sSecondary },
    seconds: r.seconds,
    billable: r.billable,
  }));
}

export async function getSummaryReport(input: SummaryInput): Promise<ReportResult<SummaryReport>> {
  const parsed = summaryInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid report options." };
  const { from, to, group, sub } = parsed.data;
  const where = entriesInRange(await getContext(), from, to);

  // One snapshot, so an entry saved between the two reads can't make the rows disagree with the total.
  const report = await getDb().transaction(
    async (tx) => {
      const rows = await sumRows(tx, where, group, sub);
      let exact = rows;
      if (sub === "tag") exact = await sumRows(tx, where, group, null);
      else if (group === "tag") exact = await sumRows(tx, where, null, null);
      return assemble(rows, exact, group, sub);
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  return { ok: true, value: report };
}

/** Time per local day of the range, or per week over 31 days, with empty buckets kept. */
export async function getSummaryChart(input: { from: string; to: string }): Promise<ReportResult<SummaryChart>> {
  const parsed = chartInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid report options." };
  const { from, to } = parsed.data;
  const me = await getContext();
  const { unit, buckets } = chartBuckets(from, to, weekStartsOn(me.user.prefs.weekStart));
  const starts = buckets.map((b) => startOfLocalDay(b.from, me.user.timezone).toISOString());

  const rows = await getDb()
    .select({
      bucket: sql<number>`width_bucket(${timeEntries.startedAt}, ${`{${starts.join(",")}}`}::timestamptz[])`,
      seconds: SECONDS,
      billable: BILLABLE,
    })
    .from(timeEntries)
    .where(entriesInRange(me, from, to))
    .groupBy(sql.raw("1"));

  const sums = new Map(rows.map((r) => [Number(r.bucket), r]));
  return {
    ok: true,
    value: {
      unit,
      buckets: buckets.map((b, i) => ({ ...b, seconds: Number(sums.get(i + 1)?.seconds ?? 0), billableSeconds: Number(sums.get(i + 1)?.billable ?? 0) })),
    },
  };
}
