import Link from "next/link";
import { Name } from "@/components/reports/summary-table";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { bucketLabel } from "@/lib/reports/chart";
import type { WeeklyGroup } from "@/lib/reports/weekly-url";
import { formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { WeeklyReport } from "@/server/reports";

const GROUP_LABELS: Record<WeeklyGroup, string> = { project: "Project", user: "User" };
const NUMBER = "px-2 text-right whitespace-nowrap tabular-nums";
const ROW_HEADER = "px-4 text-left font-medium";

/** No time is an empty cell, so the days that were worked stand out. */
const cell = (seconds: number) => (seconds > 0 ? formatDuration(seconds, "full") : "");

type Props = { report: WeeklyReport; group: WeeklyGroup; filtered: boolean };

export function WeeklyGrid({ report, group, filtered }: Props) {
  if (report.rows.length === 0) return <Empty filtered={filtered} />;
  return (
    <div data-testid="weekly-grid" className="overflow-hidden rounded-lg border bg-card shadow-xs">
      <div className="flex h-14 items-center gap-2 border-b px-4">
        <span className="text-xs text-muted-foreground">Total</span>
        <span data-testid="weekly-total" className="text-xl font-semibold tabular-nums">
          {formatDuration(report.totalSeconds, "full")}
        </span>
      </div>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="px-4">{GROUP_LABELS[group]}</TableHead>
            {report.days.map((day) => (
              <TableHead key={day} className={NUMBER}>
                {bucketLabel({ from: day, to: day })}
              </TableHead>
            ))}
            <TableHead className="px-4 text-right">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {report.rows.map((row) => (
            <TableRow key={row.key ?? "none"} data-testid="weekly-row">
              <th scope="row" className={`${ROW_HEADER} w-full max-w-0 min-w-48`}>
                <Name child={row} />
              </th>
              {row.days.map((seconds, i) => (
                <TableCell key={report.days[i]} className={NUMBER}>
                  {cell(seconds)}
                </TableCell>
              ))}
              <TableCell className={`${NUMBER} px-4 font-medium`}>{cell(row.totalSeconds)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow data-testid="weekly-total-row" className="hover:bg-transparent">
            <th scope="row" className={ROW_HEADER}>
              Total
            </th>
            {report.dayTotals.map((seconds, i) => (
              <TableCell key={report.days[i]} className={NUMBER}>
                {cell(seconds)}
              </TableCell>
            ))}
            <TableCell className={`${NUMBER} px-4`}>{cell(report.totalSeconds)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

function Empty({ filtered }: { filtered: boolean }) {
  return (
    <EmptyState
      bordered
      data-testid="weekly-empty"
      title={filtered ? "No time matches these filters" : "No time tracked in this week"}
      description={filtered ? "Change or clear the filters, or pick another week." : "Pick another week, or track time in the Time tracker."}
      action={
        <Link href="/tracker" className={cn(buttonVariants({ variant: "outline" }))}>
          Open Time tracker
        </Link>
      }
    />
  );
}
