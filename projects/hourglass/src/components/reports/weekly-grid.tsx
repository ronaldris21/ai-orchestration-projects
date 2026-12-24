import Link from "next/link";
import { Name } from "@/components/reports/summary-table";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Formatter } from "@/lib/format";
import { WEEKLY_GROUP_LABELS, type WeeklyGroup } from "@/lib/reports/weekly-url";
import { cn } from "@/lib/utils";
import type { WeeklyReport } from "@/server/reports";

// The names give room to the days on a phone, so there they take a second line before they are cut.
const PHONE_NAMES = "max-sm:px-3 max-sm:[&_[title]]:line-clamp-2 max-sm:[&_[title]]:break-words max-sm:[&_[title]]:whitespace-normal";
const NUMBER = "px-2 text-right whitespace-nowrap tabular-nums";
const ROW_HEADER = "px-4 text-left font-medium";
// The name column stays put while the days scroll under it, so its cells need an opaque fill that matches their row.
const STICKY = "sticky left-0 z-10";
// The total stays put at the other end.
const STICKY_END = "sticky right-0 z-10 border-l";
const BAND_FILL = "bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))]";
const BODY_FILL = "bg-card transition-colors duration-(--duration-fast) group-hover:bg-[color-mix(in_srgb,var(--accent)_50%,var(--card))]";

type Props = { report: WeeklyReport; group: WeeklyGroup; filtered: boolean; fmt: Formatter };

export function WeeklyGrid({ report, group, filtered, fmt }: Props) {
  if (report.rows.length === 0) return <Empty filtered={filtered} />;
  /** No time is an empty cell, so the days that were worked stand out. */
  const cell = (seconds: number) => (seconds > 0 ? fmt.duration(seconds) : "");
  return (
    <div data-testid="weekly-grid" data-ux="data" className="border-t">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={cn(STICKY, BAND_FILL, "min-w-28 px-4 lg:min-w-48")}>{WEEKLY_GROUP_LABELS[group]}</TableHead>
            {report.days.map((day) => (
              <TableHead key={day} className={cn(NUMBER, "w-16 sm:w-24")}>
                <DayName text={fmt.date(day, { weekday: true })} />
              </TableHead>
            ))}
            <TableHead className={cn(STICKY_END, BAND_FILL, "px-4 text-right")}>Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {report.rows.map((row) => (
            <TableRow key={row.key ?? "none"} data-testid="weekly-row" className="group">
              <th scope="row" className={cn(ROW_HEADER, STICKY, BODY_FILL, PHONE_NAMES, "w-full max-w-0 min-w-28 lg:min-w-48")}>
                <Name child={row} />
              </th>
              {row.days.map((seconds, i) => (
                <TableCell key={report.days[i]} className={NUMBER}>
                  {cell(seconds)}
                </TableCell>
              ))}
              <TableCell className={cn(NUMBER, STICKY_END, BODY_FILL, "px-4 font-medium")}>{cell(row.totalSeconds)}</TableCell>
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
            <TableCell className={cn(NUMBER, STICKY_END, BAND_FILL, "px-4")}>{cell(report.totalSeconds)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

/** "Mon, Nov 23" as one text, broken after the weekday on a phone so more days fit beside the names. */
function DayName({ text }: { text: string }) {
  const [weekday, ...date] = text.split(" ");
  return (
    <>
      {weekday} <br className="sm:hidden" />
      {date.join(" ")}
    </>
  );
}

function Empty({ filtered }: { filtered: boolean }) {
  return (
    <EmptyState
      className="border-t"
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
