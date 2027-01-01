export const MAX_RATE_MINOR = 1_000_000_000;

/** ISO 4217 codes in use, without funds, metals, test codes and VED. Never remove a code a workspace may have. */
export const CURRENCIES: readonly string[] = "AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW ZWG".split(" ");

/**
 * ISO 4217 decimals that are not 2. Pinned, because ICU reports 0 for HUF, COP, IDR, PKR and IQD, and an ICU upgrade
 * could change more. Changing the decimals of a listed or shipped code rescales every amount already stored in it.
 */
const NO_DECIMALS = "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split(" ");
const THREE_DECIMALS = "BHD IQD JOD KWD LYD OMR TND".split(" ");

export const currencyDigits = (code: string): number => (NO_DECIMALS.includes(code) ? 0 : THREE_DECIMALS.includes(code) ? 3 : 2);

/** What the hint for unreadable text suggests, by the currency's decimals. */
const EXAMPLES: Record<number, string> = { 0: "50", 2: "50 or 50.25", 3: "50 or 50.125" };

export type ParsedMoney = { ok: true; minor: number | null } | { ok: false; error: string };

export function parseMoney(text: string, currency: string): ParsedMoney {
  const value = text.trim();
  if (!value) return { ok: true, minor: null };
  const match = /^([0-9]+)(?:\.([0-9]+))?$/.exec(value);
  const digits = currencyDigits(currency);
  if (!match) return { ok: false, error: `Enter a number like ${EXAMPLES[digits]}.` };
  const [, whole, fraction = ""] = match;
  if (fraction.length > digits) {
    return { ok: false, error: digits === 0 ? `${currency} amounts have no decimals.` : `Use at most ${digits} decimals for ${currency}.` };
  }
  const minor = Number(whole + fraction.padEnd(digits, "0"));
  if (minor > MAX_RATE_MINOR) return { ok: false, error: `Enter ${minorToDecimal(MAX_RATE_MINOR, currency)} or less.` };
  return { ok: true, minor };
}

/** "1234.50", which `parseMoney` reads back. */
export function minorToDecimal(minor: number, currency: string): string {
  const digits = currencyDigits(currency);
  if (digits === 0) return String(minor);
  const padded = String(minor).padStart(digits + 1, "0");
  return `${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
}

const formatters = new Map<string, Intl.NumberFormat>();
function formatterOf(currency: string): Intl.NumberFormat {
  const digits = currencyDigits(currency);
  const formatter = formatters.get(currency) ?? new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits });
  formatters.set(currency, formatter);
  return formatter;
}

/** "$1,234.50", "¥5,000", "KWD 1.250". Intl gets the decimal as text, which it writes exactly; a float would round. */
export function formatMoney(minor: number, currency: string): string {
  return formatterOf(currency).format(minorToDecimal(minor, currency) as `${number}`);
}

/** `minor`: what is priced, added up. `unpricedSeconds`: the billable time that has no rate, so is not in it. */
export type Amount = { minor: number; unpricedSeconds: number };

/** "—" when none of the row's billable time has a rate. A row that is partly priced shows what is. */
export function amountText({ billableSeconds, amount }: { billableSeconds: number; amount: Amount }, currency: string): string {
  const noRate = billableSeconds > 0 && amount.unpricedSeconds === billableSeconds;
  return noRate ? "—" : formatMoney(amount.minor, currency);
}
