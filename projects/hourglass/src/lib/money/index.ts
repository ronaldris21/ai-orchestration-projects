// Money as integers in the currency's minor unit (docs/schema-contract.md, "Money"). Pure, and no zod: client bundles may load it.

export const MAX_RATE_MINOR = 1_000_000_000;

/**
 * ISO 4217 decimals that are not 2. Pinned, because ICU reports 0 for HUF, COP, IDR, PKR and IQD, and an ICU upgrade
 * could change more. Changing the decimals of a listed or shipped code rescales every amount already stored in it.
 */
const DECIMALS = new Map([
  ..."BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split(" ").map((code) => [code, 0] as const),
  ..."BHD IQD JOD KWD LYD OMR TND".split(" ").map((code) => [code, 3] as const),
]);

export function currencyDigits(code: string): number {
  return DECIMALS.get(code) ?? 2;
}

/** Units of account that nobody is paid in. */
const NOT_MONEY = ["XDR", "XSU"];

export function currencyCodes(): string[] {
  return Intl.supportedValuesOf("currency").filter((code) => !NOT_MONEY.includes(code));
}

export type ParsedMoney = { ok: true; minor: number | null } | { ok: false; error: string };

/** Reads what a person typed: null for an empty field. */
export function parseMoney(text: string, currency: string): ParsedMoney {
  const value = text.trim();
  if (!value) return { ok: true, minor: null };
  const match = /^([0-9]+)(?:\.([0-9]+))?$/.exec(value);
  if (!match) return { ok: false, error: "Enter a number like 50 or 50.25." };
  const [, whole, fraction = ""] = match;
  const digits = currencyDigits(currency);
  if (fraction.length > digits) {
    return { ok: false, error: digits === 0 ? `${currency} amounts have no decimals.` : `Use at most ${digits} decimals for ${currency}.` };
  }
  const minor = Number(whole + fraction.padEnd(digits, "0"));
  if (minor > MAX_RATE_MINOR) return { ok: false, error: `Enter ${minorToDecimal(MAX_RATE_MINOR, currency)} or less.` };
  return { ok: true, minor };
}

/** "1234.50": the value of an input or a CSV cell, which `parseMoney` reads back. */
export function minorToDecimal(minor: number, currency: string): string {
  const digits = currencyDigits(currency);
  if (digits === 0) return String(minor);
  const padded = String(minor).padStart(digits + 1, "0");
  return `${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
}

/** "$1,234.50" */
export function formatMoney(minor: number, currency: string): string {
  const digits = currencyDigits(currency);
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits });
  return format.format(minorToDecimal(minor, currency) as Intl.StringNumericLiteral);
}
