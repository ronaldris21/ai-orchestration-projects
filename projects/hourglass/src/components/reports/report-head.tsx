import type { Formatter } from "@/lib/format";

type Props = {
  totalSeconds: number;
  /** Left out where the report does not split it. */
  billableSeconds?: number;
  totalTestId?: string;
  fmt: Formatter;
  /** What changes how the sheet below is read. */
  children?: React.ReactNode;
  /** The report's export. */
  action: React.ReactNode;
};

/** The head of a report's sheet: the totals of what is under it, and its export. */
export function ReportHead({ totalSeconds, billableSeconds, totalTestId = "summary-total", fmt, children, action }: Props) {
  return (
    <div data-testid="summary-totals" className="flex min-h-16 flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2">
      <dl className="flex gap-x-8">
        <Total label="Total" value={fmt.duration(totalSeconds)} testId={totalTestId} mark="total" />
        {billableSeconds !== undefined && <Total label="Billable" value={fmt.duration(billableSeconds)} testId="summary-billable" />}
      </dl>
      {children}
      <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">{action}</div>
    </div>
  );
}

function Total({ label, value, testId, mark }: { label: string; value: string; testId: string; mark?: "total" }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd data-testid={testId} data-ux={mark} className="text-xl font-semibold tabular-nums">
        {value}
      </dd>
    </div>
  );
}

/** One report sheet. */
export const SHEET = "overflow-hidden rounded-lg border bg-card shadow-xs";
