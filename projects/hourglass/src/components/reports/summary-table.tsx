"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { amountText } from "@/lib/money";
import { formatPercent } from "@/lib/reports/percent";
import { rowKey } from "@/lib/reports/summary-cap";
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
  /** The export, in the table's header. With nothing to group there is no table and nothing to export. */
  action: React.ReactNode;
};

/** In a narrower table, a phone's or beside the donut on a small laptop, these numbers stand under the duration. */
const WIDE_ONLY = "hidden @[44rem]:table-cell";
const NARROW_ONLY = "block text-xs font-normal text-muted-foreground @[44rem]:hidden";
const NUMBER_HEAD = "px-3 text-right whitespace-nowrap sm:px-4";

export function SummaryTable({ report, groupLabel, subLabel, filtered, grouping, action }: Props) {
  const currency = report.amounts?.currency;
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
    <div data-testid="summary-table" className="@container overflow-hidden rounded-lg border bg-card shadow-xs">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b px-3 py-2 sm:px-4">
        <div className="min-w-0 flex-1">{grouping}</div>
        {action}
      </div>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="px-3 whitespace-normal sm:px-4">{subLabel ? `${groupLabel} / ${subLabel}` : groupLabel}</TableHead>
            <TableHead className={cn(NUMBER_HEAD, "sm:w-36 sm:min-w-36")}>Duration</TableHead>
            <TableHead className={cn(NUMBER_HEAD, WIDE_ONLY, "w-28 min-w-28")}>Billable</TableHead>
            {currency && <TableHead className={cn(NUMBER_HEAD, WIDE_ONLY, "w-28 min-w-28")}>Amount</TableHead>}
            <TableHead className={cn(NUMBER_HEAD, "sm:w-28 sm:min-w-28")}>% of total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {report.groups.map((group) => (
            <GroupRows key={rowKey(group)} group={group} totalSeconds={report.totalSeconds} currency={currency} />
          ))}
        </TableBody>
        <TableFooter>
          <TableRow data-testid="summary-total-row" className="hover:bg-transparent">
            <TableCell className="px-3 sm:px-4">Total</TableCell>
            <Numbers
              row={{ seconds: report.totalSeconds, billableSeconds: report.billableSeconds, amount: report.amounts?.total }}
              totalSeconds={report.totalSeconds}
              currency={currency}
              durationId="summary-total-row-duration"
            />
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

function GroupRows({ group, totalSeconds, currency }: { group: SummaryGroup; totalSeconds: number; currency: string | undefined }) {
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
        <Numbers row={group} totalSeconds={totalSeconds} currency={currency} className="font-medium" />
      </TableRow>
      {open &&
        group.children.map((child) => (
          <TableRow key={rowKey(child)} data-testid="summary-child-row" className="bg-muted/30">
            <TableCell className="w-full max-w-0 py-2 pr-3 pl-9 sm:pr-4 sm:pl-11">
              <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                <Name child={child} />
              </span>
              {child.folded !== undefined && <span className="block text-xs whitespace-normal text-muted-foreground">The export lists every description.</span>}
            </TableCell>
            <Numbers row={child} totalSeconds={totalSeconds} currency={currency} className="text-muted-foreground" />
          </TableRow>
        ))}
    </>
  );
}

/** A row's name, two lines before it is cut, and beside it the client, which drops below when both don't fit. */
export function Name({ child }: { child: Pick<SummaryChild, "key" | "label" | "color" | "secondary"> }) {
  return (
    <span className="flex min-w-0 flex-col items-start whitespace-normal sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2">
      <span className="flex max-w-full min-w-0 items-center gap-2">
        {child.color && <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: child.color }} />}
        <span className={cn("line-clamp-2 min-w-0 max-w-md break-words", child.key === null && "italic")} title={child.label}>
          {child.label}
        </span>
      </span>
      {child.secondary !== null && (
        <>
          <span className="sr-only">, </span>
          <span
            data-testid="summary-client"
            className="max-w-full min-w-0 truncate pl-[18px] text-xs font-normal text-muted-foreground sm:max-w-xs sm:pl-0"
            title={child.secondary}
          >
            {child.secondary}
          </span>
        </>
      )}
    </span>
  );
}

type NumbersProps = {
  row: Pick<SummaryChild, "seconds" | "billableSeconds" | "amount">;
  totalSeconds: number;
  /** Absent for a member, whose rows have no amount. */
  currency: string | undefined;
  className?: string;
  durationId?: string;
};

function Numbers({ row, totalSeconds, currency, className, durationId = "summary-duration" }: NumbersProps) {
  const fmt = useFormat();
  const cell = cn("px-3 text-right whitespace-nowrap tabular-nums sm:px-4", className);
  const billable = fmt.duration(row.billableSeconds);
  const amount = currency && row.amount && amountText({ billableSeconds: row.billableSeconds, amount: row.amount }, currency);
  return (
    <>
      <TableCell className={cell}>
        <span data-testid={durationId}>{fmt.duration(row.seconds)}</span>
        <span className={NARROW_ONLY}>{billable} billable</span>
        {amount && <span className={NARROW_ONLY}>{amount}</span>}
      </TableCell>
      <TableCell className={cn(cell, WIDE_ONLY)} data-testid="summary-row-billable">
        {billable}
      </TableCell>
      {amount && (
        <TableCell className={cn(cell, WIDE_ONLY)} data-testid="summary-row-amount">
          {amount}
        </TableCell>
      )}
      <TableCell className={cell}>{formatPercent(row.seconds, totalSeconds)}</TableCell>
    </>
  );
}
