import Link from "next/link";
import type { Formatter } from "@/lib/format";
import { amountText } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { SummaryReport } from "@/server/reports";

type Totals = Pick<SummaryReport, "totalSeconds" | "billableSeconds" | "amounts">;

/**
 * The report's totals, one line at the head of the chart or table they add up. A member's have no amount. `stacked`: on
 * a phone each number stands under its name, so that an owner's three fit on the one line a member's two take.
 */
export function ReportTotals({ totalSeconds, billableSeconds, amounts, stacked = false, fmt }: Totals & { stacked?: boolean; fmt: Formatter }) {
  const unpriced = amounts?.total.unpricedSeconds ?? 0;
  const total = cn("flex items-baseline gap-2", stacked && "max-sm:flex-col max-sm:gap-0");
  return (
    <div className="flex w-full flex-col gap-1">
      <dl data-testid="summary-totals" className="flex min-h-7 flex-wrap items-baseline gap-x-6">
        <div className={total}>
          <dt className="text-xs text-muted-foreground">Total</dt>
          <dd data-testid="summary-total" className="text-xl font-semibold tabular-nums">
            {fmt.duration(totalSeconds)}
          </dd>
        </div>
        <div className={total}>
          <dt className="text-xs text-muted-foreground">Billable</dt>
          <dd data-testid="summary-billable" className="text-base font-semibold tabular-nums">
            {fmt.duration(billableSeconds)}
          </dd>
        </div>
        {amounts && (
          <div className={total}>
            <dt className="text-xs text-muted-foreground">Amount</dt>
            <dd data-testid="summary-amount" className="text-base font-semibold tabular-nums">
              {amountText({ billableSeconds, amount: amounts.total }, amounts.currency)}
            </dd>
          </div>
        )}
      </dl>
      {unpriced > 0 && (
        <p data-testid="summary-unpriced" className="text-xs text-muted-foreground">
          {fmt.duration(unpriced)} of the billable time has no rate, so it is not in the amount.{" "}
          <Link href="/settings" className="rounded-sm text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Set a rate
          </Link>
        </p>
      )}
    </div>
  );
}
