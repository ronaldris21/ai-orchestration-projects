import "server-only";
// Reports (owner: CLK-15; every report query lives here). The caller comes from getContext(), never from the input:
// - A member's report holds only their own entries; owners and admins see the whole workspace.
// - Every query is filtered by workspace_id, and the sums run in SQL (group by) over time_entries_workspace_started_idx.
// - An entry is in the range by its start, in the caller's time zone (the rule the tracker uses). A running timer has no
//   duration yet and is left out.
// - Durations are integer seconds, so groups add up to the total exactly.
import { and, eq, gte, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { clients, projects, timeEntries, user } from "@/db/schema";
import { GROUPS, isCivilDate, SUB_GROUPS, type Group, type SubGroup } from "@/lib/reports/summary-url";
import { addDays, startOfLocalDay } from "@/lib/time";
import { getContext } from "./context";
import { canManageTeam } from "./roles";

export type SummaryChild = { key: string | null; label: string; color: string | null; secondary: string | null; seconds: number; billableSeconds: number };
export type SummaryGroup = SummaryChild & { children: SummaryChild[] };
export type SummaryReport = { totalSeconds: number; billableSeconds: number; groups: SummaryGroup[] };
export type ReportResult<T> = { ok: true; value: T } | { ok: false; error: string };

export const MISSING_LABELS = {
  project: "(No project)",
  client: "(No client)",
  user: "(Unknown user)",
  description: "(No description)",
} as const;

const NO_COLOR = sql<string | null>`null::text`;
type DimensionSql = { key: SQL<string | null>; label: SQL<string | null>; color: SQL<string | null>; secondary: SQL<string | null> };
const NO_DIMENSION: DimensionSql = { key: NO_COLOR, label: NO_COLOR, color: NO_COLOR, secondary: NO_COLOR };
// A project row also carries its client's name (secondary); the other dimensions have no second line.
const DIMENSIONS = {
  project: {
    key: sql<string | null>`${timeEntries.projectId}::text`,
    label: sql<string | null>`${projects.name}`,
    color: sql<string | null>`${projects.color}`,
    secondary: sql<string | null>`${clients.name}`,
  },
  client: { ...NO_DIMENSION, key: sql<string | null>`${projects.clientId}::text`, label: sql<string | null>`${clients.name}` },
  user: { ...NO_DIMENSION, key: sql<string | null>`${timeEntries.userId}`, label: sql<string | null>`${user.name}` },
  description: {
    ...NO_DIMENSION,
    key: sql<string | null>`nullif(${timeEntries.description}, '')`,
    label: sql<string | null>`nullif(${timeEntries.description}, '')`,
  },
} satisfies Record<SubGroup, DimensionSql>;

const summaryInput = z
  .object({
    from: z.string().refine(isCivilDate, "Start date is not a valid date."),
    to: z.string().refine(isCivilDate, "End date is not a valid date."),
    group: z.enum(GROUPS),
    sub: z.enum(SUB_GROUPS).nullable(),
  })
  .refine((v) => v.from <= v.to, "The start date must not be after the end date.")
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

function assemble(rows: Row[], group: Group, sub: SubGroup | null): SummaryReport {
  const groups = new Map<string, SummaryGroup>();
  for (const r of rows) {
    const seconds = Number(r.seconds);
    const billableSeconds = Number(r.billable);
    const id = r.g.key ?? "";
    const grp = groups.get(id) ?? { ...toChild(r.g, group, 0, 0), children: [] };
    groups.set(id, grp);
    grp.seconds += seconds;
    grp.billableSeconds += billableSeconds;
    if (sub) grp.children.push(toChild(r.s, sub, seconds, billableSeconds));
  }
  const sorted = [...groups.values()].sort(byDuration);
  for (const grp of sorted) grp.children.sort(byDuration);
  return {
    totalSeconds: sorted.reduce((n, x) => n + x.seconds, 0),
    billableSeconds: sorted.reduce((n, x) => n + x.billableSeconds, 0),
    groups: sorted,
  };
}

export async function getSummaryReport(input: SummaryInput): Promise<ReportResult<SummaryReport>> {
  const parsed = summaryInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid report options." };
  const { from, to, group, sub } = parsed.data;
  const me = await getContext();
  const timeZone = me.user.timezone;
  const g = DIMENSIONS[group];
  const s = sub ? DIMENSIONS[sub] : NO_DIMENSION;

  const flat = await getDb()
    .select({
      gKey: g.key,
      gLabel: g.label,
      gColor: g.color,
      gSecondary: g.secondary,
      sKey: s.key,
      sLabel: s.label,
      sColor: s.color,
      sSecondary: s.secondary,
      seconds: sql<string>`coalesce(sum(${timeEntries.durationSeconds}), 0)::bigint`,
      billable: sql<string>`coalesce(sum(${timeEntries.durationSeconds}) filter (where ${timeEntries.billable}), 0)::bigint`,
    })
    .from(timeEntries)
    .leftJoin(projects, and(eq(projects.workspaceId, timeEntries.workspaceId), eq(projects.id, timeEntries.projectId)))
    .leftJoin(clients, and(eq(clients.workspaceId, projects.workspaceId), eq(clients.id, projects.clientId)))
    .innerJoin(user, eq(user.id, timeEntries.userId))
    .where(
      and(
        eq(timeEntries.workspaceId, me.workspace.id),
        canManageTeam(me.role) ? undefined : eq(timeEntries.userId, me.user.id),
        gte(timeEntries.startedAt, startOfLocalDay(from, timeZone)),
        lt(timeEntries.startedAt, startOfLocalDay(addDays(to, 1), timeZone)),
        isNotNull(timeEntries.endedAt),
      ),
    )
    .groupBy(sql.raw(sub ? "1, 2, 3, 4, 5, 6, 7, 8" : "1, 2, 3, 4"));

  const rows: Row[] = flat.map((r) => ({
    g: { key: r.gKey, label: r.gLabel, color: r.gColor, secondary: r.gSecondary },
    s: { key: r.sKey, label: r.sLabel, color: r.sColor, secondary: r.sSecondary },
    seconds: r.seconds,
    billable: r.billable,
  }));
  return { ok: true, value: assemble(rows, group, sub) };
}
