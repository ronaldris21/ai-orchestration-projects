import { createFormatter, displayPrefs, type Formatter } from "@/lib/format";
import { currencyCodes, minorToDecimal } from "@/lib/money";
import { localDate } from "@/lib/time";
import type { Context } from "@/server/context";
import { getBilling, type Rate } from "@/server/rates";
import { EARLIEST_ENTRY_TIME } from "@/server/time-entry-input";
import { CurrencyForm } from "./currency-form";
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
  return { id, value, date, label: `${value || "No rate"}, ${period(date, next, fmt)}` };
}

/** Renders nothing for a member, so their page carries no rate and no currency. */
export async function BillingSection({ ctx }: { ctx: Context }) {
  const billing = await getBilling(ctx);
  if (!billing) return null;
  const { currency, rates, hasRates } = billing;
  const fmt = createFormatter(displayPrefs(ctx.user));
  const names = new Intl.DisplayNames("en", { type: "currency" });
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">Billing</h2>
      <div className="@container flex flex-col gap-5 rounded-lg border bg-card p-5 shadow-xs">
        <CurrencyForm key={currency} currency={currency} options={currencyCodes().map((code) => ({ code, name: names.of(code) ?? code }))} />
        <DefaultRate currency={currency} today={localDate(new Date(), fmt.timeZone)} hasRates={hasRates} rates={rates.map((rate, i) => rateRow(rate, rates[i - 1]?.from, currency, fmt))} />
      </div>
    </section>
  );
}
