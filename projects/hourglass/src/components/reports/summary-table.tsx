"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatPercent } from "@/lib/reports/percent";
import { useFormat } from "@/lib/format/provider";
import { cn } from "@/lib/utils";
import type { SummaryChild, SummaryGroup, SummaryReport } from "@/server/reports";

type Props = {
  report: SummaryReport;
  groupLabel: string;
  subLabel: string | null;
  filtered: boolean;
  /** The grouping selects, which stay when there is nothing to group. */
  grouping: React.ReactNode;
};

export function SummaryTable({ report, groupLabel, subLabel, filtered, grouping }: Props) {
  const fmt = useFormat();
  if (report.groups.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        {grouping}
      <EmptyState
        bordered
        data-testid="summary-empty"
        title={filtered ? "No time matches these filters" : "No time tracked in this range"}
        description={filtered ? "Change or clear the filters, or pick another date range." : "Pick another date range, or track time in the Time tracker."}
        action={
          <Link href="/tracker" className={cn(buttonVariants({ variant: "outline" }))}>
            Open Time tracker
          </Link>
        }
      />
      </div>
    );
  }
  return (
    <div data-testid="summary-table" data-ux="data" className="overflow-hidden rounded-lg border bg-card shadow-xs">
      <div className="border-b px-3 py-2 sm:px-4">{grouping}</div>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="px-3 sm:px-4">{subLabel ? `${groupLabel} / ${subLabel}` : groupLabel}</TableHead>
            <TableHead className="px-3 text-right whitespace-nowrap sm:w-36 sm:min-w-36 sm:px-4">Duration</TableHead>
            <TableHead className="px-3 text-right whitespace-nowrap sm:w-28 sm:min-w-28 sm:px-4">% of total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {report.groups.map((group) => (
            <GroupRows key={rowKey(group)} group={group} totalSeconds={report.totalSeconds} />
          ))}
        </TableBody>
        <TableFooter>
          <TableRow data-testid="summary-total-row" className="hover:bg-transparent">
            <TableCell className="px-3 sm:px-4">Total</TableCell>
            <TableCell className="px-3 text-right whitespace-nowrap tabular-nums sm:px-4" data-testid="summary-total-row-duration">
              {fmt.duration(report.totalSeconds)}
            </TableCell>
            <TableCell className="px-3 text-right whitespace-nowrap tabular-nums sm:px-4">{formatPercent(report.totalSeconds, report.totalSeconds)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

/** A description can be any text, so a real key never collides with the "no value" row. */
const rowKey = (row: SummaryChild) => (row.key === null ? "none" : `key:${row.key}`);

function GroupRows({ group, totalSeconds }: { group: SummaryGroup; totalSeconds: number }) {
  const [open, setOpen] = useState(false);
  const expandable = group.children.length > 0;
  return (
    <>
      <TableRow data-testid="summary-group-row">
        <TableCell className="w-full max-w-0 px-3 sm:px-4">
          {expandable ? (
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
              className="-ml-1 flex max-w-full min-w-0 items-start gap-2 rounded-sm p-1 sm:items-center text-left font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <ChevronRight aria-hidden className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground sm:mt-0 transition-transform duration-(--duration-fast)", open && "rotate-90")} />
              <Name child={group} />
            </button>
          ) : (
            <span className="flex min-w-0 items-center gap-2 font-medium">
              <Name child={group} />
            </span>
          )}
        </TableCell>
        <Numbers child={group} totalSeconds={totalSeconds} className="font-medium" />
      </TableRow>
      {open &&
        group.children.map((child) => (
          <TableRow key={rowKey(child)} data-testid="summary-child-row" className="bg-muted/30">
            <TableCell className="w-full max-w-0 py-2 pr-3 pl-9 sm:pr-4 sm:pl-11">
              <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                <Name child={child} />
              </span>
            </TableCell>
            <Numbers child={child} totalSeconds={totalSeconds} className="text-muted-foreground" />
          </TableRow>
        ))}
    </>
  );
}

type NameProps = { child: Pick<SummaryChild, "key" | "label" | "color" | "secondary">; twoLines?: boolean };

/** `twoLines` lets a long name take a second line on a phone before it is cut. */
export function Name({ child, twoLines }: NameProps) {
  return (
    <span className="flex min-w-0 flex-col items-start sm:flex-row sm:items-center sm:gap-2">
      <span className="flex max-w-full min-w-0 items-center gap-2">
        {child.color && <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: child.color }} />}
        <span className={cn("min-w-0 max-w-md truncate", twoLines && "max-sm:line-clamp-2 max-sm:break-words max-sm:whitespace-normal", child.key === null && "italic")} title={child.label}>
          {child.label}
        </span>
      </span>
      {child.secondary !== null && (
        <>
          <span className="sr-only">, </span>
          <span
            data-testid="summary-client"
            className="max-w-full min-w-0 truncate pl-[18px] text-xs font-normal text-muted-foreground sm:max-w-xs sm:shrink-[2] sm:pl-0"
            title={child.secondary}
          >
            {child.secondary}
          </span>
        </>
      )}
    </span>
  );
}

function Numbers({ child, totalSeconds, className }: { child: SummaryChild; totalSeconds: number; className?: string }) {
  const fmt = useFormat();
  return (
    <>
      <TableCell className={cn("px-3 text-right whitespace-nowrap tabular-nums sm:px-4", className)} data-testid="summary-duration">
        {fmt.duration(child.seconds)}
      </TableCell>
      <TableCell className={cn("px-3 text-right whitespace-nowrap tabular-nums sm:px-4", className)}>{formatPercent(child.seconds, totalSeconds)}</TableCell>
    </>
  );
}
