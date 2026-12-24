import type { Formatter } from "@/lib/format";

export function ReportTotals({ totalSeconds, billableSeconds, fmt }: { totalSeconds: number; billableSeconds: number; fmt: Formatter }) {
  return (
    <dl data-testid="summary-totals" className="flex flex-wrap gap-x-12 gap-y-4 rounded-lg border bg-card p-4 shadow-xs">
      <div>
        <dt className="text-xs text-muted-foreground">Total</dt>
        <dd data-testid="summary-total" data-ux="total" className="text-xl font-semibold tabular-nums">
          {fmt.duration(totalSeconds)}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Billable</dt>
        <dd data-testid="summary-billable" className="text-xl font-semibold tabular-nums">
          {fmt.duration(billableSeconds)}
        </dd>
      </div>
    </dl>
  );
}
