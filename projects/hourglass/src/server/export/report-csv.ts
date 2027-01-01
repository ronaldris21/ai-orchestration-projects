import "server-only";
// The reports as CSV files (CLK-23). The rows come from the report queries, so a file holds what its page shows and a
// member's file holds only their own time. Dates are ISO and durations exact whatever the viewer's display preferences:
// the file is for spreadsheets.
import { ID_FILTERS, knownFilters, type ReportFilterState } from "@/lib/reports/filters";
import { formatPercent } from "@/lib/reports/percent";
import { DIMENSION_LABELS } from "@/lib/reports/summary-url";
import { WEEKLY_GROUP_LABELS } from "@/lib/reports/weekly-url";
import { createStamper, formatDuration } from "@/lib/time";
import { getDetailedExport, getReportFilterOptions, getSummaryReport, getWeeklyReport, type ReportResult, type SummaryChild, type SummaryInput, type WeeklyInput } from "../reports";
import type { AddRows } from "./send-file";

/** The days a file covers, for its name. */
type Covered = Promise<ReportResult<{ from: string; to: string }>>;

const clock = (seconds: number) => formatDuration(seconds, "full");
/** 6 decimals: rounded to 2, rows lose up to 18 s each and the column no longer adds up to the total. */
const hours = (seconds: number) => (seconds / 3600).toFixed(6);
/** A project row also names its client, as the screen does under the project. */
const name = (row: Pick<SummaryChild, "label" | "secondary">) => (row.secondary === null ? row.label : `${row.label} - ${row.secondary}`);

/** A page drops a filter id its viewer can't use and shows the filter gone. A file shows nothing, so it is refused. */
export async function dropsFilter(filters: ReportFilterState): Promise<boolean> {
  if (!ID_FILTERS.some((key) => filters[key].length > 0)) return false;
  const known = knownFilters(filters, await getReportFilterOptions());
  return ID_FILTERS.some((key) => known[key].length < filters[key].length);
}

export async function detailedCsv(input: Parameters<typeof getDetailedExport>[0], add: AddRows): Covered {
  const result = await getDetailedExport(input, ({ timeZone, showEmail }) => {
    const email = (value: string) => (showEmail ? [value] : []);
    const stamp = createStamper(timeZone);
    add([["Date", "Start", "End", "User", ...email("Email"), "Client", "Project", "Description", "Tags", "Billable", "Duration (h:mm:ss)", "Duration (decimal hours)"]]);
    return (entries) =>
      add(
        entries.map((e) => {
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
            e.tags.map((tag) => tag.name).join(";"),
            e.billable ? "Yes" : "No",
            clock(e.durationSeconds),
            hours(e.durationSeconds),
          ];
        }),
      );
  });
  return result.ok ? { ok: true, value: { from: input.from, to: input.to } } : result;
}

/**
 * Each group, then its sub-groups, in the expanded table's order. A row with no sub-group is the group's total. Where the
 * table folds descriptions into "Other", the file lists every one.
 */
export async function summaryCsv(input: SummaryInput, add: AddRows): Covered {
  const result = await getSummaryReport(input, { everyDescription: true });
  if (!result.ok) return result;
  const { totalSeconds, groups } = result.value;
  const row = (group: string, sub: string, seconds: number) => [group, sub, clock(seconds), hours(seconds), formatPercent(seconds, totalSeconds)];
  const header = [DIMENSION_LABELS[input.group], input.sub ? DIMENSION_LABELS[input.sub] : "Sub-group", "Duration (h:mm:ss)", "Duration (decimal hours)", "% of total"];
  const rows = groups.flatMap((g) => [row(name(g), "", g.seconds), ...g.children.map((child) => row(name(g), name(child), child.seconds))]);
  add([header, ...rows, row("Total", "", totalSeconds)]);
  return { ok: true, value: { from: input.from, to: input.to } };
}

export async function weeklyCsv(input: WeeklyInput, add: AddRows): Covered {
  const result = await getWeeklyReport(input);
  if (!result.ok) return result;
  const { days, rows, dayTotals, totalSeconds } = result.value;
  const cells = (seconds: number[]) => seconds.map((s) => (s > 0 ? clock(s) : ""));
  const header = [WEEKLY_GROUP_LABELS[input.group], ...days, "Total"];
  const body = rows.map((row) => [name(row), ...cells([...row.days, row.totalSeconds])]);
  add([header, ...body, ["Total", ...cells([...dayTotals, totalSeconds])]]);
  return { ok: true, value: { from: days[0]!, to: days.at(-1)! } };
}
