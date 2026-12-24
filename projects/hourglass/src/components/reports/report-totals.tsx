import type { Formatter } from "@/lib/format";

/** The report's totals, as one line at the head of the chart or table they total. */
export function ReportTotals({ totalSeconds, billableSeconds, fmt }: { totalSeconds: number; billableSeconds: number; fmt: Formatter }) {
  return (
    <dl data-testid="summary-totals" className="flex h-7 w-full items-baseline gap-6">
      <div className="flex items-baseline gap-2">
        <dt className="text-xs text-muted-foreground">Total</dt>
        <dd data-testid="summary-total" data-ux="total" className="text-xl font-semibold tabular-nums">
          {fmt.duration(totalSeconds)}
        </dd>
      </div>
      <div className="flex items-baseline gap-2">
        <dt className="text-xs text-muted-foreground">Billable</dt>
        <dd data-testid="summary-billable" className="text-xl font-semibold tabular-nums">
          {fmt.duration(billableSeconds)}
        </dd>
      </div>
    </dl>
  );
}
