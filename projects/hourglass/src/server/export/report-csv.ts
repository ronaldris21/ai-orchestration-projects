import "server-only";
// The reports as CSV files (CLK-23). The rows come from the report queries, so a file holds what its page shows and a
// member's file holds only their own time. Dates are ISO and durations exact whatever the viewer's display preferences:
// the file is for spreadsheets.
import { guardFormula, toCsv } from "@/lib/reports/csv";
import { formatPercent } from "@/lib/reports/percent";
import { DIMENSION_LABELS } from "@/lib/reports/summary-url";
import { WEEKLY_GROUP_LABELS } from "@/lib/reports/weekly-url";
import { createStamper, formatDuration } from "@/lib/time";
import { getContext } from "../context";
import { getDetailedExport, getSummaryReport, getWeeklyReport, type ReportResult, type SummaryChild, type SummaryInput, type WeeklyInput } from "../reports";
import { canManageTeam } from "../roles";

export type CsvFile = { from: string; to: string; csv: string };

const clock = (seconds: number) => formatDuration(seconds, "full");
const hours = (seconds: number) => formatDuration(seconds, "decimal");
const file = (from: string, to: string, rows: string[][]): ReportResult<CsvFile> => ({ ok: true, value: { from, to, csv: toCsv(rows) } });
/** A project row also names its client, as the screen does under the project. */
const name = (row: Pick<SummaryChild, "label" | "secondary">) => (row.secondary === null ? row.label : `${row.label} - ${row.secondary}`);

export async function detailedCsv(input: Parameters<typeof getDetailedExport>[0]): Promise<ReportResult<CsvFile>> {
  const result = await getDetailedExport(input);
  if (!result.ok) return result;
  const me = await getContext();
  const email = (value: string) => (canManageTeam(me.role) ? [value] : []);
  const stamp = createStamper(me.user.timezone);
  const header = ["Date", "Start", "End", "User", ...email("Email"), "Client", "Project", "Description", "Tags", "Billable", "Duration (h:mm:ss)", "Duration (decimal hours)"];
  const rows = result.value.map((e) => {
    const start = stamp(e.startedAt);
    return [
      start.slice(0, 10),
      start,
      stamp(e.endedAt),
      e.userName,
      ...email(e.email ?? ""),
      e.project?.clientName ?? "",
      e.project?.name ?? "",
      e.description,
      // Each tag is guarded: where ";" is the list separator, every tag starts a cell of its own.
      e.tags.map((tag) => guardFormula(tag.name)).join(";"),
      e.billable ? "Yes" : "No",
      clock(e.durationSeconds),
      hours(e.durationSeconds),
    ];
  });
  return file(input.from, input.to, [header, ...rows]);
}

/** Each group, then its sub-groups, as the expanded table shows them. A row with no sub-group is the group's total. */
export async function summaryCsv(input: SummaryInput): Promise<ReportResult<CsvFile>> {
  const result = await getSummaryReport(input);
  if (!result.ok) return result;
  const { totalSeconds, groups } = result.value;
  const row = (group: string, sub: string, seconds: number) => [group, sub, clock(seconds), hours(seconds), formatPercent(seconds, totalSeconds)];
  const header = [DIMENSION_LABELS[input.group], input.sub ? DIMENSION_LABELS[input.sub] : "Sub-group", "Duration (h:mm:ss)", "Duration (decimal hours)", "% of total"];
  const rows = groups.flatMap((g) => [row(name(g), "", g.seconds), ...g.children.map((child) => row(name(g), name(child), child.seconds))]);
  return file(input.from, input.to, [header, ...rows, row("Total", "", totalSeconds)]);
}

export async function weeklyCsv(input: WeeklyInput): Promise<ReportResult<CsvFile>> {
  const result = await getWeeklyReport(input);
  if (!result.ok) return result;
  const { days, rows, dayTotals, totalSeconds } = result.value;
  const cells = (seconds: number[]) => seconds.map((s) => (s > 0 ? clock(s) : ""));
  const header = [WEEKLY_GROUP_LABELS[input.group], ...days, "Total"];
  const body = rows.map((row) => [name(row), ...cells([...row.days, row.totalSeconds])]);
  return file(days[0]!, days.at(-1)!, [header, ...body, ["Total", ...cells([...dayTotals, totalSeconds])]]);
}
