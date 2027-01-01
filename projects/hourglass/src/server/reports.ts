import "server-only";
// Reports (owner: CLK-15; every report query lives here). The caller comes from getContext(), never from the input:
// - A member's report holds only their own entries; owners and admins see the whole workspace.
// - Every query is filtered by workspace_id, and the sums run in SQL (group by) over time_entries_workspace_started_idx.
// - Every report selects its entries with buildEntryFilter, the one place the filter bar's choices become SQL.
// - An entry is in the range by its start, in the caller's time zone (the rule the tracker uses). A running timer has no
//   duration yet and is left out.
// - Durations are integer seconds, so groups add up to the total exactly. Tag rows are the exception: an entry counts in
//   each of its tags, so totals and the groups above a tag level are summed without the tag join.
// - A Summary group names its largest descriptions and Postgres sums the others into one row (lib/reports/summary-cap.ts).
import { and, eq, exists, gte, inArray, isNotNull, isNull, lt, notExists, or, sql, type SQL } from "drizzle-orm";
import { cache } from "react";
import { z } from "zod";
import type { EntryView } from "@/components/tracker/entry-row";
import { getDb } from "@/db/client";
import { clients, projects, tags, timeEntries, timeEntryTags, user, workspaceMembers } from "@/db/schema";
import { weekStartsOn } from "@/lib/format";
import { line } from "@/lib/input";
import { chartBuckets, type ChartBucket, type ChartUnit } from "@/lib/reports/chart";
import { MAX_EXPORT_ENTRIES } from "@/lib/reports/csv";
import {
  ID_FILTERS,
  knownFilters,
  MAX_FILTER_ID_LENGTH,
  MAX_FILTER_IDS,
  NO_FILTERS,
  NONE,
  type ReportFilterOptions,
  type ReportFilterState,
} from "@/lib/reports/filters";
import { foldedLast, MAX_DESCRIPTION_ROWS, otherLabel } from "@/lib/reports/summary-cap";
import { GROUPS, isCivilDate, MAX_PAGE, SUB_GROUPS, type Group, type SubGroup } from "@/lib/reports/summary-url";
import { WEEKLY_GROUPS, type WeeklyGroup } from "@/lib/reports/weekly-url";
import { MAX_DESCRIPTION_LENGTH } from "@/lib/text";
import { addDays, startOfLocalDay, startOfWeekDate } from "@/lib/time";
import { listClients } from "./clients";
import { getContext, type Context } from "./context";
import { eachEntryPage, loadEntryViews, NEWEST_FIRST } from "./entry-refs";
import { finishedRow } from "./entry-row";
import { listProjects } from "./projects";
import { canManageTeam } from "./roles";
import { listTags } from "./tags";

/** `folded` marks the "Other" row of a capped group: how many entries it sums. */
export type SummaryChild = { key: string | null; label: string; color: string | null; secondary: string | null; seconds: number; billableSeconds: number; folded?: number };
export type SummaryGroup = SummaryChild & { children: SummaryChild[] };
export type SummaryReport = { totalSeconds: number; billableSeconds: number; groups: SummaryGroup[] };
export type SummaryBucket = ChartBucket & { seconds: number; billableSeconds: number };
export type SummaryChart = { unit: ChartUnit; buckets: SummaryBucket[] };
export type ReportResult<T> = { ok: true; value: T } | { ok: false; error: string };
/** A row of the detailed report. `userName` is null for a member, who only ever sees their own time. */
export type DetailedEntry = EntryView & { userName: string | null };
/** One page of entries; `totalSeconds`, `billableSeconds` and `count` cover the whole filtered set. */
export type DetailedReport = {
  totalSeconds: number;
  billableSeconds: number;
  count: number;
  page: number;
  pageCount: number;
  pageSize: number;
  entries: DetailedEntry[];
};
export const DETAIL_PAGE_SIZE = 50;
export type ExportEntry = EntryView & { userName: string; email: string | null };
/** What a file needs to write the entries, read once with them so its columns can't disagree with its rows. */
export type DetailedExport = { timeZone: string; showEmail: boolean };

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

const filterIds = z.array(z.string().max(MAX_FILTER_ID_LENGTH)).max(MAX_FILTER_IDS, "Too many filter values.");
const filtersInput = z.object({
  team: filterIds,
  client: filterIds,
  project: filterIds,
  tag: filterIds,
  billable: z.boolean().nullable(),
  description: z.string().max(MAX_DESCRIPTION_LENGTH, "The description filter is too long."),
});
const civilDate = (message: string) => line(10, message).refine(isCivilDate, message);
const rangeInput = z.object({
  from: civilDate("Start date is not a valid date."),
  to: civilDate("End date is not a valid date."),
  filters: filtersInput.default(NO_FILTERS),
});
const inOrder = (v: { from: string; to: string }) => v.from <= v.to;
const OUT_OF_ORDER = "The start date must not be after the end date.";

const orderedRangeInput = rangeInput.refine(inOrder, OUT_OF_ORDER);
const summaryInput = rangeInput
  .extend({ group: z.enum(GROUPS), sub: z.enum(SUB_GROUPS).nullable() })
  .refine(inOrder, OUT_OF_ORDER)
  .refine((v) => v.sub !== v.group, "The second level must differ from the first.");

const detailedInput = rangeInput.extend({ page: z.number().int().min(1).max(MAX_PAGE) }).refine(inOrder, OUT_OF_ORDER);

type EntryQuery = { from: string; to: string; filters?: ReportFilterState };
export type SummaryInput = EntryQuery & { group: Group; sub: SubGroup | null };

type Level = { key: string | null; label: string | null; color: string | null; secondary: string | null };
type Row = { g: Level; s: Level; seconds: string; billable: string; folded?: number };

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

/** A row's line under its group. Under a client the client line is left out, and "Other" says what it holds. */
function childOf(r: Row, group: Group, sub: SubGroup): SummaryChild {
  const child = toChild(r.s, sub, Number(r.seconds), Number(r.billable));
  if (r.folded !== undefined) return { ...child, label: otherLabel(r.folded), folded: r.folded };
  return group === "client" ? { ...child, secondary: null } : child;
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
      grp.children.push(childOf(r, group, sub));
    }
  }
  if (sub === "tag") {
    for (const r of exact) Object.assign(groups.get(r.g.key ?? "")!, { seconds: Number(r.seconds), billableSeconds: Number(r.billable) });
  }
  const sorted = [...groups.values()].sort(byDuration);
  for (const grp of sorted) grp.children.sort((a, b) => foldedLast(a, b) || byDuration(a, b));
  return {
    totalSeconds: exact.reduce((n, r) => n + Number(r.seconds), 0),
    billableSeconds: exact.reduce((n, r) => n + Number(r.billable), 0),
    groups: sorted,
  };
}

/** Everyone with a membership or with time in the workspace, so a former member's time can still be picked out. */
async function workspacePeople(workspaceId: string) {
  const db = getDb();
  const members = db.select({ id: workspaceMembers.userId }).from(workspaceMembers).where(eq(workspaceMembers.workspaceId, workspaceId));
  const tracked = db.selectDistinct({ id: timeEntries.userId }).from(timeEntries).where(eq(timeEntries.workspaceId, workspaceId));
  return db
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(inArray(user.id, members.union(tracked)))
    .orderBy(sql`lower(${user.name})`, user.id);
}

/** Everything the caller may filter by, archived items included since old time still points at them. */
const filterOptions = cache(async (me: Context): Promise<ReportFilterOptions> => {
  const [people, clientRows, projectRows, tagRows] = await Promise.all([
    canManageTeam(me.role) ? workspacePeople(me.workspace.id) : null,
    listClients(me, { status: "all" }),
    listProjects(me, { status: "all" }),
    listTags(me, { status: "all" }),
  ]);
  const archived = (row: { archivedAt: Date | null }) => row.archivedAt !== null;
  return {
    team: people && people.map((p) => ({ id: p.id, name: p.name, archived: false })),
    client: clientRows.map((c) => ({ id: c.id, name: c.name, archived: archived(c) })),
    project: projectRows.map((p) => ({ id: p.id, name: p.name, archived: archived(p), detail: p.clientName, color: p.color })),
    tag: tagRows.map((t) => ({ id: t.id, name: t.name, archived: archived(t) })),
  };
});

export async function getReportFilterOptions(): Promise<ReportFilterOptions> {
  return filterOptions(await getContext());
}

/** The chosen ids, and whether "(none)" is chosen too. */
const split = (chosen: string[]) => ({ ids: chosen.filter((id) => id !== NONE), none: chosen.includes(NONE) });

function onProjects(chosen: string[]): SQL | undefined {
  const { ids, none } = split(chosen);
  return or(ids.length ? inArray(timeEntries.projectId, ids) : undefined, none ? isNull(timeEntries.projectId) : undefined);
}

/** "(none)" is the report's "(No client)": no project, or a project without a client. */
function onClients(chosen: string[]): SQL | undefined {
  const { ids, none } = split(chosen);
  const entryProject = (condition: SQL) =>
    getDb()
      .select({ one: sql`1` })
      .from(projects)
      .where(and(eq(projects.workspaceId, timeEntries.workspaceId), eq(projects.id, timeEntries.projectId), condition));
  return or(
    ids.length ? exists(entryProject(inArray(projects.clientId, ids))) : undefined,
    none ? notExists(entryProject(isNotNull(projects.clientId))) : undefined,
  );
}

/** An entry matches when it has any of the chosen tags. A subquery, so an entry with two of them still counts once. */
function onTags(chosen: string[]): SQL | undefined {
  const { ids, none } = split(chosen);
  const links = (condition?: SQL) =>
    getDb()
      .select({ one: sql`1` })
      .from(timeEntryTags)
      .where(and(eq(timeEntryTags.workspaceId, timeEntries.workspaceId), eq(timeEntryTags.timeEntryId, timeEntries.id), condition));
  return or(ids.length ? exists(links(inArray(timeEntryTags.tagId, ids))) : undefined, none ? notExists(links()) : undefined);
}

/**
 * The finished entries the caller may see that start in the range (in the caller's time zone) and match the filters.
 * Ids that aren't the workspace's are dropped first, and so is a member's team filter. The conditions read time_entries
 * only (the rest are subqueries), so a report can join whatever it likes.
 */
async function buildEntryFilter(me: Context, { from, to, filters = NO_FILTERS }: EntryQuery): Promise<SQL | undefined> {
  const picksIds = ID_FILTERS.some((key) => filters[key].length > 0);
  const f = picksIds ? knownFilters(filters, await filterOptions(me)) : filters;
  return and(
    eq(timeEntries.workspaceId, me.workspace.id),
    canManageTeam(me.role) ? undefined : eq(timeEntries.userId, me.user.id),
    gte(timeEntries.startedAt, startOfLocalDay(from, me.user.timezone)),
    lt(timeEntries.startedAt, startOfLocalDay(addDays(to, 1), me.user.timezone)),
    isNotNull(timeEntries.endedAt),
    f.team.length ? inArray(timeEntries.userId, f.team) : undefined,
    onClients(f.client),
    onProjects(f.project),
    onTags(f.tag),
    f.billable === null ? undefined : eq(timeEntries.billable, f.billable),
    // strpos, not LIKE: "%" and "_" in the search are ordinary characters.
    f.description ? sql`strpos(lower(${timeEntries.description}), lower(${f.description})) > 0` : undefined,
  );
}

const SECONDS = sql<string>`coalesce(sum(${timeEntries.durationSeconds}), 0)::bigint`;
const BILLABLE = sql<string>`coalesce(sum(${timeEntries.durationSeconds}) filter (where ${timeEntries.billable}), 0)::bigint`;

type Reader = Pick<ReturnType<typeof getDb>, "select">;

/** How a report joins an entry to the names it groups by. */
const ENTRY_PROJECT = and(eq(projects.workspaceId, timeEntries.workspaceId), eq(projects.id, timeEntries.projectId));
const PROJECT_CLIENT = and(eq(clients.workspaceId, projects.workspaceId), eq(clients.id, projects.clientId));
const ENTRY_USER = eq(user.id, timeEntries.userId);

/** The 1-based position, in `starts` (ascending instants), of the bucket an entry starts in. */
const startBucket = (starts: string[]) => sql<number>`width_bucket(${timeEntries.startedAt}, ${`{${starts.join(",")}}`}::timestamptz[])`;

/** How many entries a row holds, and its place among its group's rows. Only a capped report asks for them. */
type Rank = { entries: SQL<string | null>; place: SQL<string | null> };
const UNRANKED: Rank = { entries: sql<string | null>`null::bigint`, place: sql<string | null>`null::bigint` };

type Pair = { group: SubGroup | null; sub: SubGroup | null; rank?: Rank };

/** One row for each group and sub-group, with the names both go by. */
function pairRows(db: Reader, where: SQL | undefined, { group, sub, rank = UNRANKED }: Pair) {
  const g = group ? DIMENSIONS[group] : NO_DIMENSION;
  const s = sub ? DIMENSIONS[sub] : NO_DIMENSION;
  let query = db
    .select({
      gKey: g.key.as("g_key"),
      gLabel: g.label.as("g_label"),
      gColor: g.color.as("g_color"),
      gSecondary: g.secondary.as("g_secondary"),
      sKey: s.key.as("s_key"),
      sLabel: s.label.as("s_label"),
      sColor: s.color.as("s_color"),
      sSecondary: s.secondary.as("s_secondary"),
      seconds: SECONDS.as("seconds"),
      billable: BILLABLE.as("billable"),
      entries: rank.entries.as("entries"),
      place: rank.place.as("place"),
    })
    .from(timeEntries)
    .leftJoin(projects, ENTRY_PROJECT)
    .leftJoin(clients, PROJECT_CLIENT)
    .innerJoin(user, ENTRY_USER)
    .$dynamic();
  if (group === "tag" || sub === "tag") {
    query = query
      .leftJoin(timeEntryTags, and(eq(timeEntryTags.workspaceId, timeEntries.workspaceId), eq(timeEntryTags.timeEntryId, timeEntries.id)))
      .leftJoin(tags, and(eq(tags.workspaceId, timeEntryTags.workspaceId), eq(tags.id, timeEntryTags.tagId)));
  }
  return query.where(where).groupBy(sql.raw(sub ? "1, 2, 3, 4, 5, 6, 7, 8" : "1, 2, 3, 4"));
}

type Flat = Record<"gKey" | "gLabel" | "gColor" | "gSecondary" | "sKey" | "sLabel" | "sColor" | "sSecondary", string | null> & { seconds: string; billable: string };

const toRow = (r: Flat): Row => ({
  g: { key: r.gKey, label: r.gLabel, color: r.gColor, secondary: r.gSecondary },
  s: { key: r.sKey, label: r.sLabel, color: r.sColor, secondary: r.sSecondary },
  seconds: r.seconds,
  billable: r.billable,
});

async function sumRows(db: Reader, where: SQL | undefined, group: SubGroup | null, sub: SubGroup | null): Promise<Row[]> {
  return (await pairRows(db, where, { group, sub })).map(toRow);
}

/** The same rows, but past each group's largest descriptions the others are summed into one, before they leave Postgres. */
async function cappedRows(db: Reader, where: SQL | undefined, group: Group): Promise<Row[]> {
  const inGroup = sql`partition by ${DIMENSIONS[group].key} order by sum(${timeEntries.durationSeconds}) desc, ${DIMENSIONS.description.key} nulls first`;
  const rank = { entries: sql<string>`count(*)`, place: sql<string>`row_number() over (${inGroup})` };
  const pair = pairRows(db, where, { group, sub: "description", rank }).as("pair");
  const named = sql`${pair.place} <= ${MAX_DESCRIPTION_ROWS}`;
  const rows = await db
    .select({
      gKey: pair.gKey,
      gLabel: pair.gLabel,
      gColor: pair.gColor,
      gSecondary: pair.gSecondary,
      sKey: sql<string | null>`case when ${named} then ${pair.sKey} end`,
      sLabel: sql<string | null>`case when ${named} then ${pair.sLabel} end`,
      sColor: NO_COLOR,
      sSecondary: NO_COLOR,
      // Apart from "(No description)", which has no key either.
      other: sql<boolean>`not (${named})`,
      seconds: sql<string>`sum(${pair.seconds})::bigint`,
      billable: sql<string>`sum(${pair.billable})::bigint`,
      entries: sql<string>`sum(${pair.entries})::bigint`,
    })
    .from(pair)
    .groupBy(sql.raw("1, 2, 3, 4, 5, 6, 7, 8, 9"));
  return rows.map((r) => (r.other ? { ...toRow(r), folded: Number(r.entries) } : toRow(r)));
}

/** `everyDescription` is for the file (CLK-23), which lists them all. It is no part of the input a URL can fill. */
export async function getSummaryReport(input: SummaryInput, { everyDescription = false } = {}): Promise<ReportResult<SummaryReport>> {
  const parsed = summaryInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid report options." };
  const { group, sub } = parsed.data;
  const where = await buildEntryFilter(await getContext(), parsed.data);

  // One snapshot, so an entry saved between the two reads can't make the rows disagree with the total.
  const report = await getDb().transaction(
    async (tx) => {
      const capped = sub === "description" && !everyDescription;
      const rows = capped ? await cappedRows(tx, where, group) : await sumRows(tx, where, group, sub);
      let exact = rows;
      if (sub === "tag") exact = await sumRows(tx, where, group, null);
      else if (group === "tag") exact = await sumRows(tx, where, null, null);
      return assemble(rows, exact, group, sub);
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  return { ok: true, value: report };
}

/** One row of the weekly grid: a project or a person, with seconds per day of the week. */
export type WeeklyRow = { key: string | null; label: string; color: string | null; secondary: string | null; days: number[]; totalSeconds: number };
export type WeeklyReport = { days: string[]; rows: WeeklyRow[]; dayTotals: number[]; totalSeconds: number };
export type WeeklyInput = { day: string; group: WeeklyGroup; idle: boolean; filters?: ReportFilterState };

const weeklyInput = z.object({
  day: civilDate("The week is not a valid date."),
  group: z.enum(WEEKLY_GROUPS),
  idle: z.boolean(),
  filters: filtersInput.default(NO_FILTERS),
});

type WeeklyCell = Level & { day: number; seconds: string };

async function weeklyCells(where: SQL | undefined, group: WeeklyGroup, starts: string[]): Promise<WeeklyCell[]> {
  const dimension = DIMENSIONS[group];
  return getDb()
    .select({ ...dimension, day: startBucket(starts), seconds: SECONDS })
    .from(timeEntries)
    .leftJoin(projects, ENTRY_PROJECT)
    .leftJoin(clients, PROJECT_CLIENT)
    .innerJoin(user, ENTRY_USER)
    .where(where)
    .groupBy(sql.raw("1, 2, 3, 4, 5"));
}

/** The workspace's current members, narrowed by the team filter: the people a week may have no time from. */
async function teamMembers(me: Context, filters: ReportFilterState): Promise<Level[]> {
  const { team } = knownFilters(filters, await filterOptions(me));
  const rows = await getDb()
    .select({ key: user.id, label: user.name })
    .from(workspaceMembers)
    .innerJoin(user, eq(user.id, workspaceMembers.userId))
    .where(and(eq(workspaceMembers.workspaceId, me.workspace.id), team.length ? inArray(user.id, team) : undefined));
  return rows.map((row) => ({ ...row, color: null, secondary: null }));
}

/** Rows by name, and every total added up from the same cells, so the grid can't disagree with itself. */
function toGrid(days: string[], group: WeeklyGroup, cells: WeeklyCell[], listed: Level[]): WeeklyReport {
  const rows = new Map<string, WeeklyRow>();
  const rowFor = (level: Level) => {
    const id = level.key ?? "";
    const { key, label, color, secondary } = toChild(level, group, 0, 0);
    const row = rows.get(id) ?? { key, label, color, secondary, days: days.map(() => 0), totalSeconds: 0 };
    rows.set(id, row);
    return row;
  };
  listed.forEach(rowFor);
  for (const c of cells) {
    const row = rowFor(c);
    row.days[Number(c.day) - 1]! += Number(c.seconds);
    row.totalSeconds += Number(c.seconds);
  }
  const sorted = [...rows.values()].sort(
    (a, b) => a.label.localeCompare(b.label) || (a.secondary ?? "").localeCompare(b.secondary ?? "") || (a.key ?? "").localeCompare(b.key ?? ""),
  );
  const dayTotals = days.map((_, i) => sorted.reduce((n, row) => n + row.days[i]!, 0));
  return { days, rows: sorted, dayTotals, totalSeconds: dayTotals.reduce((n, s) => n + s, 0) };
}

/** The week holding `day`, in the caller's time zone, as a grid. `idle` adds members without time, for owners and admins. */
export async function getWeeklyReport(input: WeeklyInput): Promise<ReportResult<WeeklyReport>> {
  const parsed = weeklyInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid report options." };
  const { day, group, idle, filters } = parsed.data;
  const me = await getContext();
  const first = startOfWeekDate(day, weekStartsOn(me.user.prefs.weekStart));
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i));
  const where = await buildEntryFilter(me, { from: days[0]!, to: days[6]!, filters });
  const starts = days.map((d) => startOfLocalDay(d, me.user.timezone).toISOString());
  const listsMembers = idle && group === "user" && canManageTeam(me.role);
  const [cells, listed] = await Promise.all([weeklyCells(where, group, starts), listsMembers ? teamMembers(me, filters) : []]);
  return { ok: true, value: toGrid(days, group, cells, listed) };
}

/** Time per local day of the range, or per week over 31 days, with empty buckets kept. */
export async function getSummaryChart(input: EntryQuery): Promise<ReportResult<SummaryChart>> {
  const parsed = orderedRangeInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid report options." };
  const { from, to } = parsed.data;
  const me = await getContext();
  const { unit, buckets } = chartBuckets(from, to, weekStartsOn(me.user.prefs.weekStart));
  const starts = buckets.map((b) => startOfLocalDay(b.from, me.user.timezone).toISOString());

  const rows = await getDb()
    .select({
      bucket: startBucket(starts),
      seconds: SECONDS,
      billable: BILLABLE,
    })
    .from(timeEntries)
    .where(await buildEntryFilter(me, parsed.data))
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

/** One page of the entries behind a report. A page past the end answers the last one. */
export async function getDetailedReport(input: EntryQuery & { page: number }): Promise<ReportResult<DetailedReport>> {
  const parsed = detailedInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid report options." };
  const me = await getContext();
  const where = await buildEntryFilter(me, parsed.data);
  const people = (await filterOptions(me)).team;
  const names = people && new Map(people.map((p) => [p.id, p.name]));
  const userName = (userId: string) => (names ? (names.get(userId) ?? MISSING_LABELS.user) : null);

  // One snapshot, so the count and the totals are the ones of the rows.
  const report = await getDb().transaction(
    async (tx) => {
      const [sums] = await tx.select({ count: sql<string>`count(*)`, seconds: SECONDS, billable: BILLABLE }).from(timeEntries).where(where);
      const count = Number(sums?.count ?? 0);
      const pageCount = Math.max(1, Math.ceil(count / DETAIL_PAGE_SIZE));
      const page = Math.min(parsed.data.page, pageCount);
      const rows = await loadEntryViews(tx, where, NEWEST_FIRST, { limit: DETAIL_PAGE_SIZE, offset: (page - 1) * DETAIL_PAGE_SIZE });
      const entries = rows.flatMap((row) => {
        const view = finishedRow(row);
        return view ? [{ ...view, userName: userName(row.userId) }] : [];
      });
      return { totalSeconds: Number(sums?.seconds ?? 0), billableSeconds: Number(sums?.billable ?? 0), count, page, pageCount, pageSize: DETAIL_PAGE_SIZE, entries };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  return { ok: true, value: report };
}

/**
 * Every entry behind the detailed report, in its order, handed over a page at a time. `start` is called once, before any
 * page, also when there is none. Past the limit it is refused: a cut file wouldn't add up.
 */
export async function getDetailedExport(input: EntryQuery, start: (sheet: DetailedExport) => (entries: ExportEntry[]) => void): Promise<ReportResult<null>> {
  const parsed = orderedRangeInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid report options." };
  const me = await getContext();
  const where = await buildEntryFilter(me, parsed.data);
  const showEmail = canManageTeam(me.role);

  return getDb().transaction(
    async (tx): Promise<ReportResult<null>> => {
      const [sums] = await tx.select({ count: sql<string>`count(*)` }).from(timeEntries).where(where);
      const count = Number(sums?.count ?? 0);
      if (count > MAX_EXPORT_ENTRIES) {
        const [has, holds] = [count, MAX_EXPORT_ENTRIES].map((n) => n.toLocaleString("en-US"));
        return { ok: false, error: `This report has ${has} entries and an export holds up to ${holds}. Choose a shorter date range or add filters.` };
      }
      const authors = tx.select({ id: timeEntries.userId }).from(timeEntries).where(where);
      const people = await tx.select({ id: user.id, name: user.name, email: user.email, deletedAt: user.deletedAt }).from(user).where(inArray(user.id, authors));
      // A deleted person's address is a made-up one.
      const byId = new Map(people.map((p) => [p.id, { name: p.name, email: p.deletedAt ? null : p.email }]));
      const onPage = start({ timeZone: me.user.timezone, showEmail });
      await eachEntryPage(tx, where, (rows) =>
        onPage(
          rows.flatMap((row) => {
            const view = finishedRow(row);
            const person = byId.get(row.userId);
            return view ? [{ ...view, userName: person?.name ?? MISSING_LABELS.user, email: showEmail ? (person?.email ?? null) : null }] : [];
          }),
        ),
      );
      return { ok: true, value: null };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
