import Link from "next/link";
import { WeeklyGrouping } from "@/components/reports/weekly-controls";
import { Name } from "@/components/reports/summary-table";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Formatter } from "@/lib/format";
import { WEEKLY_GROUP_LABELS, type WeeklyGroup } from "@/lib/reports/weekly-url";
import { cn } from "@/lib/utils";
import type { WeeklyReport } from "@/server/reports";

const NUMBER = "px-2 text-right whitespace-nowrap tabular-nums";
const ROW_HEADER = "px-4 text-left font-medium";
// The name column stays put while the days scroll under it, so its cells need an opaque fill that matches their row.
const STICKY = "sticky left-0 z-10";
const BAND_FILL = "bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))]";
const BODY_FILL = "bg-card transition-colors duration-(--duration-fast) group-hover:bg-[color-mix(in_srgb,var(--accent)_50%,var(--card))]";

// The total column stays at the right edge the same way, so a narrow screen always shows each row's name and total.
const PINNED = "sticky right-0 z-10 border-l";

type Props = { report: WeeklyReport; group: WeeklyGroup; filtered: boolean; fmt: Formatter; canListPeople: boolean };

export function WeeklyGrid({ report, group, filtered, fmt, canListPeople }: Props) {
  /** No time is an empty cell, so the days that were worked stand out. */
  const cell = (seconds: number) => (seconds > 0 ? fmt.duration(seconds) : "");
  return (
    <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2">
        <p className="flex items-baseline gap-2">
          <span className="text-xs text-muted-foreground">Total</span>
          <span data-testid="weekly-total" data-ux="total" className="text-xl font-semibold tabular-nums">
            {fmt.duration(report.totalSeconds)}
          </span>
        </p>
        <WeeklyGrouping canListPeople={canListPeople} />
      </div>
      {report.rows.length === 0 ? <Empty filtered={filtered} /> : <Grid report={report} group={group} cell={cell} fmt={fmt} />}
    </div>
  );
}

function Grid({ report, group, cell, fmt }: { report: WeeklyReport; group: WeeklyGroup; cell: (seconds: number) => string; fmt: Formatter }) {
  return (
    <div data-testid="weekly-grid" data-ux="data">
      <Table containerProps={{ role: "region", "aria-label": "Hours by day", tabIndex: 0, className: "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" }}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={cn(STICKY, BAND_FILL, "min-w-36 px-4 lg:min-w-48")}>{WEEKLY_GROUP_LABELS[group]}</TableHead>
            {report.days.map((day) => (
              <TableHead key={day} className={cn(NUMBER, "w-24")}>
                {fmt.date(day, { weekday: true })}
              </TableHead>
            ))}
            <TableHead className={cn(PINNED, BAND_FILL, "px-4 text-right")}>Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {report.rows.map((row) => (
            <TableRow key={row.key ?? "none"} data-testid="weekly-row" className="group">
              <th scope="row" className={cn(ROW_HEADER, STICKY, BODY_FILL, "w-full max-w-0 min-w-36 lg:min-w-48")}>
                <Name child={row} />
              </th>
              {row.days.map((seconds, i) => (
                <TableCell key={report.days[i]} className={NUMBER}>
                  {cell(seconds)}
                </TableCell>
              ))}
              <TableCell className={cn(NUMBER, PINNED, BODY_FILL, "px-4 font-medium")}>{cell(row.totalSeconds)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow data-testid="weekly-total-row" className="hover:bg-transparent">
            <th scope="row" className={cn(ROW_HEADER, STICKY, BAND_FILL)}>
              Total
            </th>
            {report.dayTotals.map((seconds, i) => (
              <TableCell key={report.days[i]} className={NUMBER}>
                {cell(seconds)}
              </TableCell>
            ))}
            <TableCell className={cn(NUMBER, PINNED, BAND_FILL, "px-4")}>{cell(report.totalSeconds)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

function Empty({ filtered }: { filtered: boolean }) {
  return (
    <EmptyState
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
