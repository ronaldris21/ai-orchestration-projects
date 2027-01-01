import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { ScrollCues } from "@/components/reports/scroll-cues";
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
// On a phone the columns have set widths, so exactly two whole days sit between the name and the total, and the days
// scroll one whole column at a time. PHONE_NAME and PHONE_END are the widths the scroll padding and the day columns are cut from.
const PHONE_SCROLL = "max-sm:snap-x max-sm:snap-mandatory max-sm:scroll-pl-35 max-sm:scroll-pr-20";
const PHONE_NAME = "max-sm:w-35 max-sm:max-w-none max-sm:px-3";
const PHONE_DAY = "max-sm:w-[calc((100cqw-13.75rem)/2)] max-sm:snap-start max-sm:px-1";
const PHONE_END = "max-sm:w-20 max-sm:px-2";
// The name column stays put while the days scroll under it, so its cells need an opaque fill that matches their row.
// While days are hidden under it, its edge is shaded (see ScrollCues).
const STICKY =
  "sticky left-0 z-10 after:pointer-events-none after:absolute after:inset-y-0 after:left-full after:w-2.5 after:bg-linear-to-r after:from-foreground/15 after:to-transparent after:opacity-0 group-data-[more-start]/days:after:opacity-100";
// The total column stays put at the other edge.
const STICKY_END =
  "sticky right-0 z-10 before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:w-2.5 before:bg-linear-to-l before:from-foreground/15 before:to-transparent before:opacity-0 group-data-[more-end]/days:before:opacity-100";
const BAND_FILL = "bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))]";
const BODY_FILL = "bg-card transition-colors duration-(--duration-fast) group-hover:bg-[color-mix(in_srgb,var(--accent)_50%,var(--card))]";

type Props = { report: WeeklyReport; group: WeeklyGroup; filtered: boolean; fmt: Formatter; grouping: React.ReactNode; action: React.ReactNode };

export function WeeklyGrid({ report, group, filtered, fmt, grouping, action }: Props) {
  const empty = report.rows.length === 0;
  // One tree, empty or filled: the grouping controls keep their place in it, so changing them keeps the focus on them
  // even when the answer empties or fills the week.
  return (
    <ScrollCues
      data-testid={empty ? undefined : "weekly-grid"}
      className={empty ? "flex flex-col gap-3" : "group/days @container overflow-hidden rounded-lg border bg-card shadow-xs"}
    >
      <div className={empty ? undefined : "flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-2 sm:px-4"}>
        {empty ? null : <Total seconds={report.totalSeconds} fmt={fmt} />}
        {/* On a phone the export stays beside the total and the grouping takes the next line. */}
        <div className={empty ? undefined : "flex flex-1 justify-end max-sm:order-last max-sm:basis-full max-sm:justify-start"}>{grouping}</div>
        {empty ? null : action}
      </div>
      {empty ? <Empty filtered={filtered} /> : <Days report={report} group={group} fmt={fmt} />}
    </ScrollCues>
  );
}

function Total({ seconds, fmt }: { seconds: number; fmt: Formatter }) {
  return (
    <p className="flex items-baseline gap-2">
      <span className="text-xs text-muted-foreground">Total</span>
      <span data-testid="weekly-total" className="text-xl font-semibold tabular-nums">
        {fmt.duration(seconds)}
      </span>
    </p>
  );
}

function Days({ report, group, fmt }: Pick<Props, "report" | "group" | "fmt">) {
  /** No time is an empty cell, so the days that were worked stand out. */
  const cell = (seconds: number) => (seconds > 0 ? fmt.duration(seconds) : "");
  return (
    <Table scrollLabel="Time per day" className="max-sm:table-fixed" containerClassName={PHONE_SCROLL}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className={cn(STICKY, BAND_FILL, PHONE_NAME, "sm:min-w-32 sm:px-4 lg:min-w-48")}>
            {WEEKLY_GROUP_LABELS[group]}
            <ChevronLeft aria-hidden className="invisible ml-1 inline size-3.5 group-data-[more-start]/days:visible" />
          </TableHead>
          {report.days.map((day) => (
            <TableHead key={day} className={cn(NUMBER, "w-24", PHONE_DAY)}>
              <DayName name={fmt.date(day, { weekday: true })} />
            </TableHead>
          ))}
          <TableHead className={cn(STICKY_END, BAND_FILL, PHONE_END, "text-right sm:px-4")}>
            <ChevronRight aria-hidden className="invisible mr-0.5 inline size-3.5 group-data-[more-end]/days:visible" />
            Total
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {report.rows.map((row) => (
          <TableRow key={row.key ?? "none"} data-testid="weekly-row" className="group">
            <th scope="row" className={cn(ROW_HEADER, STICKY, BODY_FILL, PHONE_NAME, "sm:w-full sm:max-w-0 sm:min-w-32 lg:min-w-48")}>
              <Name child={row} />
            </th>
            {row.days.map((seconds, i) => (
              <TableCell key={report.days[i]} className={cn(NUMBER, PHONE_DAY)}>
                {cell(seconds)}
              </TableCell>
            ))}
            <TableCell className={cn(NUMBER, STICKY_END, BODY_FILL, PHONE_END, "font-medium sm:px-4")}>{cell(row.totalSeconds)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
      <TableFooter>
        <TableRow data-testid="weekly-total-row" className="hover:bg-transparent">
          <th scope="row" className={cn(ROW_HEADER, STICKY, BAND_FILL, PHONE_NAME)}>
            Total
          </th>
          {report.dayTotals.map((seconds, i) => (
            <TableCell key={report.days[i]} className={cn(NUMBER, PHONE_DAY)}>
              {cell(seconds)}
            </TableCell>
          ))}
          <TableCell className={cn(NUMBER, STICKY_END, BAND_FILL, PHONE_END, "sm:px-4")}>{cell(report.totalSeconds)}</TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  );
}

/** "Mon, Mar 9" as one line, or on a phone the weekday above the date. */
function DayName({ name }: { name: string }) {
  const [weekday, ...rest] = name.split(", ");
  return (
    <>
      <span className="max-sm:block">{weekday},</span> <span className="max-sm:block">{rest.join(", ")}</span>
    </>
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
