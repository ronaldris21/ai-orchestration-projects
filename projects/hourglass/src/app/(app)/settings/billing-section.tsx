import { RateEditor } from "@/components/rates/rate-editor";
import { CURRENCIES } from "@/lib/money";
import type { Context } from "@/server/context";
import { readRateView } from "@/server/rate-view";
import { CurrencyForm } from "./currency-form";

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
  const view = await readRateView(ctx, null);
  if (!view) return null;
  const { currency } = view;
  return (
    <>
      <h2 className="mt-3 text-base font-semibold">Billing</h2>
      <CurrencyForm key={ctx.workspace.id} currency={currency} options={currencyOptions(currency)} />
      {/* The currency is in the key: an amount half typed for one currency must not be saved in another. */}
      <div className="rounded-lg border bg-card p-5 shadow-xs">
        <RateEditor key={`${ctx.workspace.id} ${currency}`} scope={null} view={view} />
      </div>
    </>
  );
}
