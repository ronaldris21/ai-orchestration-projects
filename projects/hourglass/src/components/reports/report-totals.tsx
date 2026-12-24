import { formatDuration } from "@/lib/time";

/** The Total and Billable of a report's whole filtered set. */
export function ReportTotals({ totalSeconds, billableSeconds }: { totalSeconds: number; billableSeconds: number }) {
  return (
    <dl data-testid="summary-totals" className="flex flex-wrap gap-x-12 gap-y-4 rounded-lg border bg-card p-4 shadow-xs">
      <div>
        <dt className="text-xs text-muted-foreground">Total</dt>
        <dd data-testid="summary-total" className="text-xl font-semibold tabular-nums">
          {formatDuration(totalSeconds, "full")}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Billable</dt>
        <dd data-testid="summary-billable" className="text-xl font-semibold tabular-nums">
          {formatDuration(billableSeconds, "full")}
        </dd>
      </div>
    </dl>
  );
}
