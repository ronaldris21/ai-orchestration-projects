import { describe, expect, it } from "vitest";
import { currencyCodes, currencyDigits, formatMoney, MAX_RATE_MINOR, minorToDecimal, parseMoney } from ".";

const minor = (text: string, currency = "USD") => {
  const parsed = parseMoney(text, currency);
  return parsed.ok ? parsed.minor : parsed.error;
};

describe("currency decimals", () => {
  it("follow ISO 4217, not the runtime's ICU data", () => {
    expect(["USD", "JPY", "KWD"].map(currencyDigits)).toEqual([2, 0, 3]);
    expect(["HUF", "COP", "IDR", "PKR"].map(currencyDigits)).toEqual([2, 2, 2, 2]);
    expect(currencyDigits("IQD")).toBe(3);
  });

  it("offers every currency people can be paid in", () => {
    expect(currencyCodes()).toEqual(expect.arrayContaining(["USD", "EUR", "JPY", "KWD"]));
    expect(currencyCodes()).not.toContain("XDR");
    expect(currencyCodes()).not.toContain("XSU");
  });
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

describe("printing money", () => {
  it.each([
    [123450, "USD", "1234.50", "$1,234.50"],
    [5, "USD", "0.05", "$0.05"],
    [0, "USD", "0.00", "$0.00"],
    [5000, "JPY", "5000", "¥5,000"],
    [5, "KWD", "0.005", "KWD\u00a00.005"],
    [5025, "HUF", "50.25", "HUF\u00a050.25"],
  ])("%i minor units of %s", (amount, currency, decimal, formatted) => {
    expect(minorToDecimal(amount, currency)).toBe(decimal);
    expect(formatMoney(amount, currency)).toBe(formatted);
    expect(minor(decimal, currency)).toBe(amount);
  });
});
