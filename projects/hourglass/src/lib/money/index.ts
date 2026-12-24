// Money as integers in the currency's minor unit (docs/schema-contract.md, "Money"). Pure, and no zod: client bundles may load it.

export const MAX_RATE_MINOR = 1_000_000_000;

/**
 * ISO 4217 decimals that are not 2. Pinned, because ICU reports 0 for HUF, COP, IDR, PKR and IQD, and an ICU upgrade
 * could change more. Changing the decimals of a listed or shipped code rescales every amount already stored in it.
 */
const NO_DECIMALS = "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split(" ");
const THREE_DECIMALS = "BHD IQD JOD KWD LYD OMR TND".split(" ");

export const currencyDigits = (code: string): number => (NO_DECIMALS.includes(code) ? 0 : THREE_DECIMALS.includes(code) ? 3 : 2);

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
