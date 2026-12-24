import type { Formatter } from "@/lib/format";

/** The report's two numbers, at the head of the chart or table they total. A fixed height, so loading moves nothing. */
export function ReportTotals({ totalSeconds, billableSeconds, fmt }: { totalSeconds: number; billableSeconds: number; fmt: Formatter }) {
  return (
    <dl data-testid="summary-totals" className="flex h-14 flex-wrap items-center gap-x-8 px-4">
      <div className="flex items-baseline gap-2">
        <dt className="text-xs text-muted-foreground">Total</dt>
        <dd data-testid="summary-total" data-ux="total" className="text-xl font-semibold tabular-nums">
          {fmt.duration(totalSeconds)}
        </dd>
      </div>
      <div className="flex items-baseline gap-2">
        <dt className="text-xs text-muted-foreground">Billable</dt>
        <dd data-testid="summary-billable" className="text-base font-medium tabular-nums">
          {fmt.duration(billableSeconds)}
        </dd>
      </div>
    </dl>
  );
}
