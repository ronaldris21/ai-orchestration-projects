import "server-only";
// A scope's rates, worded for the screen. Who may see them is decided by getBilling, and nowhere here.
import { createFormatter, displayPrefs, type Formatter } from "@/lib/format";
import { minorToDecimal } from "@/lib/money";
import { localDate } from "@/lib/time";
import type { Context } from "./context";
import { getBilling, type Rate, type RateScope } from "./rates";
import { EARLIEST_ENTRY_TIME } from "./time-entry-input";

/** `date` is null for a rate that starts at the beginning. `amount` is empty for "no rate". `label` names the amount and its period. */
export type RateRow = { id: number; value: string; amount: string; date: string | null; label: string };
/** `rates`: latest start first. `hasRates` and `kept` are about every scope, as in `Billing`. */
export type RateView = { currency: string; today: string; hasRates: boolean; kept: string[]; rates: RateRow[] };

/** "from Jun 1, 2026", "Jan 1 to May 31, 2026", "until May 31, 2026". `next` is the start of the rate that ends this one. */
function period(from: string | null, next: Date | undefined, fmt: Formatter): string {
  if (!next) return from ? `from ${fmt.date(from, { year: true })}` : "from the beginning";
  const last = localDate(new Date(next.getTime() - 1), fmt.timeZone);
  const end = fmt.date(last, { year: true });
  return from ? `${fmt.date(from, { year: from.slice(0, 4) !== last.slice(0, 4) })} to ${end}` : `until ${end}`;
}

function rateRow({ id, minor, from }: Rate, next: Date | undefined, currency: string, fmt: Formatter): RateRow {
  const date = from.getTime() === EARLIEST_ENTRY_TIME.getTime() ? null : localDate(from, fmt.timeZone);
  const value = minor === null ? "" : minorToDecimal(minor, currency);
  const amount = value && `${value} ${currency} per hour`;
  return { id, value, amount, date, label: `${amount || "No rate"}, ${period(date, next, fmt)}` };
}

/** getBilling, in the caller's format and time zone. Null where it answers null: for a member, and for a scope that is not in this workspace. */
export async function readRateView(ctx: Context, scope: RateScope): Promise<RateView | null> {
  const billing = await getBilling(ctx, scope);
  if (!billing) return null;
  const { currency, rates, hasRates, kept } = billing;
  const fmt = createFormatter(displayPrefs(ctx.user));
  return { currency, today: localDate(new Date(), fmt.timeZone), hasRates, kept, rates: rates.map((rate, i) => rateRow(rate, rates[i - 1]?.from, currency, fmt)) };
}
