import { createFormatter, displayPrefs, type Formatter } from "@/lib/format";
import { CURRENCIES, minorToDecimal } from "@/lib/money";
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
  const amount = value && `${value} ${currency} per hour`;
  return { id, value, amount, date, label: `${amount || "No rate"}, ${period(date, next, fmt)}` };
}

const NAMES = new Intl.DisplayNames(["en"], { type: "currency" });

/** "EUR · Euro", or the code alone without a name. The workspace's own code is offered even when no longer listed. */
function currencyOptions(own: string): { code: string; label: string }[] {
  const codes = CURRENCIES.includes(own) ? CURRENCIES : [...CURRENCIES, own].sort();
  return codes.map((code) => {
    const name = NAMES.of(code);
    return { code, label: name && name !== code ? `${code} · ${name}` : code };
  });
}

export async function BillingSection({ ctx }: { ctx: Context }) {
  const billing = await getBilling(ctx);
  if (!billing) return null;
  const { currency, rates, hasRates, kept } = billing;
  const fmt = createFormatter(displayPrefs(ctx.user));
  return (
    <>
      <h2 className="mt-3 text-base font-semibold">Billing</h2>
      <CurrencyForm key={ctx.workspace.id} workspaceId={ctx.workspace.id} currency={currency} options={currencyOptions(currency)} />
      {/* The currency is in the key: an amount half typed for one currency must not be saved in another. */}
      <DefaultRate key={`${ctx.workspace.id} ${currency}`} kept={kept} workspaceId={ctx.workspace.id} currency={currency} today={localDate(new Date(), fmt.timeZone)} hasRates={hasRates} rates={rates.map((rate, i) => rateRow(rate, rates[i - 1]?.from, currency, fmt))} />
    </>
  );
}
