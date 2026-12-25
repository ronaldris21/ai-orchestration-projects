import Link from "next/link";
import { ReportTotals } from "@/components/reports/report-totals";
import { Name } from "@/components/reports/summary-table";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Formatter } from "@/lib/format";
import { formatPercent } from "@/lib/reports/percent";
import { cn } from "@/lib/utils";
import type { MyWeek } from "@/server/dashboard";

const CARD = "overflow-hidden rounded-lg border bg-card shadow-xs";
const CARD_HEAD = "flex min-h-12 items-center border-b px-3 py-2 sm:px-4";
const CELL = "px-3 sm:px-4";
const NUMBER = cn(CELL, "text-right whitespace-nowrap tabular-nums");

type Props = { week: MyWeek; fmt: Formatter };

/** The week's totals over its seven days, and beside them the projects with most time. */
export function WeekView({ week, fmt }: Props) {
  // No finished entry at all, not only no time.
  if (week.projects.length === 0) return <Empty />;
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
      <Days week={week} fmt={fmt} />
      <TopProjects week={week} fmt={fmt} />
    </div>
  );
}

function Days({ week, fmt }: Props) {
  return (
    <div data-testid="my-week-days" className={CARD}>
      <div className={CARD_HEAD}>
        <ReportTotals totalSeconds={week.totalSeconds} billableSeconds={week.billableSeconds} fmt={fmt} />
      </div>
      <Table aria-label="Time per day">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={CELL}>Day</TableHead>
            <TableHead className={cn(CELL, "text-right")}>Duration</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {week.days.map(({ date, seconds }) => (
            <TableRow key={date} data-testid="my-week-day" data-row-id={date}>
              <th scope="row" className={cn(CELL, "text-left font-normal", date === week.today && "font-semibold")} aria-current={date === week.today ? "date" : undefined}>
                {fmt.date(date, { weekday: true })}
              </th>
              {/* No time is an empty cell, as in the weekly report, so the days that were worked stand out. */}
              <TableCell className={NUMBER}>{seconds > 0 ? fmt.duration(seconds) : ""}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function TopProjects({ week, fmt }: Props) {
  return (
    <div data-testid="my-week-projects" className={CARD}>
      <div className={CARD_HEAD}>
        <h2 className="text-sm font-medium">Top projects</h2>
      </div>
      <Table aria-label="Top projects">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={CELL}>Project</TableHead>
            <TableHead className={cn(CELL, "text-right sm:w-32 sm:min-w-32")}>Duration</TableHead>
            <TableHead className={cn(CELL, "text-right sm:w-28 sm:min-w-28")}>% of total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {week.projects.map((project) => (
            <TableRow key={project.key ?? "none"} data-testid="my-week-project" data-row-id={project.key ?? "none"}>
              <th scope="row" className={cn(CELL, "w-full max-w-0 py-2 text-left font-medium")}>
                <Name child={project} />
              </th>
              <TableCell className={NUMBER}>{fmt.duration(project.seconds)}</TableCell>
              <TableCell className={NUMBER}>{formatPercent(project.seconds, week.totalSeconds)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function Empty() {
  return (
    <EmptyState
      bordered
      data-testid="my-week-empty"
      title="No time tracked in this week"
      description="Pick another week, or track time in the Time tracker."
      action={
        <Link href="/tracker" className={cn(buttonVariants({ variant: "outline" }))}>
          Open Time tracker
        </Link>
      }
    />
  );
}
