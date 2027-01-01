import { describe, expect, it } from "vitest";
import { amountText, CURRENCIES, currencyDigits, formatMoney, MAX_RATE_MINOR, minorToDecimal, parseMoney } from ".";

const minor = (text: string, currency = "USD") => {
  const parsed = parseMoney(text, currency);
  return parsed.ok ? parsed.minor : parsed.error;
};

it("takes a currency's decimals from ISO 4217, not from the runtime's ICU data", () => {
  expect(["USD", "JPY", "KWD"].map(currencyDigits)).toEqual([2, 0, 3]);
  expect(["HUF", "COP", "IDR", "PKR", "IQD"].map(currencyDigits)).toEqual([2, 2, 2, 2, 3]);
});

describe("parseMoney", () => {
  it.each([
    ["50", "USD", 5000],
    ["50.5", "USD", 5050],
    [" 50.25 ", "USD", 5025],
    ["0", "USD", 0],
    ["0.29", "USD", 29],
    ["1.15", "USD", 115],
    ["10000000", "USD", MAX_RATE_MINOR],
    ["5000", "JPY", 5000],
    ["5.125", "KWD", 5125],
    ["50.25", "HUF", 5025],
  ])("reads %j in %s as %i minor units", (text, currency, expected) => {
    expect(minor(text, currency)).toBe(expected);
  });

  it.each(["", "   "])("reads %j as no rate", (text) => {
    expect(minor(text)).toBeNull();
  });

  it.each([
    ["50.555", "USD", "Use at most 2 decimals for USD."],
    ["50.5", "JPY", "JPY amounts have no decimals."],
    ["10000000.01", "USD", "Enter 10000000.00 or less."],
    ["9".repeat(4000), "USD", "Enter 10000000.00 or less."],
    ["1000000001", "JPY", "Enter 1000000000 or less."],
  ])("refuses %j in %s", (text, currency, error) => {
    expect(minor(text, currency)).toBe(error);
  });

  it.each(["-1", "+1", "50,5", "1,000", "1e3", "0x10", "5 0", "$50", "50.", ".5", "Infinity", "٥"])("refuses %j", (text) => {
    expect(minor(text)).toBe("Enter a number like 50 or 50.25.");
  });
});

it.each([
  [123450, "USD", "1234.50"],
  [5, "USD", "0.05"],
  [0, "USD", "0.00"],
  [5000, "JPY", "5000"],
  [5, "KWD", "0.005"],
])("prints %i minor units of %s as %s, which reads back the same", (amount, currency, decimal) => {
  expect(minorToDecimal(amount, currency)).toBe(decimal);
  expect(minor(decimal, currency)).toBe(amount);
});

it("offers 154 currencies, sorted, each once, without withdrawn codes, funds or metals", () => {
  expect(CURRENCIES).toHaveLength(154);
  expect([...new Set(CURRENCIES)].sort()).toEqual(CURRENCIES);
  for (const code of CURRENCIES) expect(code).toMatch(/^[A-Z]{3}$/);
  for (const code of ["HRK", "BGN", "ZWL", "SLL", "CLF", "XDR", "XAU", "XXX", "XTS", "VED"]) expect(CURRENCIES).not.toContain(code);
});

it("offers every currency with 0 or 3 decimals", () => {
  const withDigits = (digits: number) => CURRENCIES.filter((code) => currencyDigits(code) === digits).join(" ");
  expect(withDigits(0)).toBe("BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF");
  expect(withDigits(3)).toBe("BHD IQD JOD KWD LYD OMR TND");
});

it.each([
  ["JPY", "Enter a number like 50."],
  ["USD", "Enter a number like 50 or 50.25."],
  ["KWD", "Enter a number like 50 or 50.125."],
])("the hint for unreadable text fits %s", (currency, hint) => {
  expect(minor("abc", currency)).toBe(hint);
});

// The space after a code is a no-break one.
it.each([
  [123_450, "USD", "$1,234.50"],
  [5000, "JPY", "¥5,000"],
  [1250, "KWD", "KWD\u00a01.250"],
  // ICU has no decimals for the forint, and the app has two.
  [123_450, "HUF", "HUF\u00a01,234.50"],
  [0, "USD", "$0.00"],
  [999_000_000_000, "KWD", "KWD\u00a0999,000,000.000"],
  // As a float this would end in .90 or .92.
  [Number.MAX_SAFE_INTEGER, "USD", "$90,071,992,547,409.91"],
])("writes %i minor units of %s as %j", (amount, currency, text) => {
  expect(formatMoney(amount, currency)).toBe(text);
});

it.each([
  ["all of it has no rate", 3600, { minor: 0, unpricedSeconds: 3600 }, "—"],
  ["part of it has no rate", 3600, { minor: 5000, unpricedSeconds: 600 }, "$50.00"],
  ["part of it has no rate and the rest a rate of 0", 3600, { minor: 0, unpricedSeconds: 600 }, "$0.00"],
  ["its rate is 0", 3600, { minor: 0, unpricedSeconds: 0 }, "$0.00"],
  ["nothing is billable", 0, { minor: 0, unpricedSeconds: 0 }, "$0.00"],
])("a row's amount when %s", (_, billableSeconds, amount, text) => {
  expect(amountText({ billableSeconds, amount }, "USD")).toBe(text);
});
