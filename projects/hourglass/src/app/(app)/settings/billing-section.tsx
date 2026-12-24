import { createFormatter, displayPrefs, type Formatter } from "@/lib/format";
import { minorToDecimal } from "@/lib/money";
import { localDate } from "@/lib/time";
import type { Context } from "@/server/context";
import { getBilling, type Rate } from "@/server/rates";
import { EARLIEST_ENTRY_TIME } from "@/server/time-entry-input";
import { DefaultRate } from "./default-rate";

/** "from Jun 1, 2026", "Jan 1 to May 31, 2026", "until May 31, 2026". `next` is the start of the rate that ends this one. */
function period(from: string | null, next: Date | undefined, fmt: Formatter): string {
  if (!next) return from ? `from ${fmt.date(from, { year: true })}` : "from the beginning";
  const last = localDate(new Date(next.getTime() - 1), fmt.timeZone);
  const end = fmt.date(last, { year: true });
  return from ? `${fmt.date(from, { year: from.slice(0, 4) !== last.slice(0, 4) })} to ${end}` : `until ${end}`;
}

function rateRow({ id, minor, from }: Rate, next: Date | undefined, currency: string, fmt: Formatter) {
  const date = from.getTime() === EARLIEST_ENTRY_TIME.getTime() ? null : localDate(from, fmt.timeZone);
  const value = minor === null ? "" : minorToDecimal(minor, currency);
  const amount = value && `${value} ${currency} per hour`;
  return { id, value, amount, date, label: `${amount || "No rate"}, ${period(date, next, fmt)}` };
}

export async function BillingSection({ ctx }: { ctx: Context }) {
  const billing = await getBilling(ctx);
  if (!billing) return null;
  const { currency, rates, hasRates } = billing;
  const fmt = createFormatter(displayPrefs(ctx.user));
  return (
    <>
      <h2 className="mt-3 text-base font-semibold">Billing</h2>
      <DefaultRate key={ctx.workspace.id} workspaceId={ctx.workspace.id} currency={currency} today={localDate(new Date(), fmt.timeZone)} hasRates={hasRates} rates={rates.map((rate, i) => rateRow(rate, rates[i - 1]?.from, currency, fmt))} />
    </>
  );
}
