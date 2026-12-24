/** RFC 4180 CSV for spreadsheets (CLK-23). The BOM is what makes Excel read the file as UTF-8. */

/** The most entries one export holds: several years of a small team, and well inside the statement limit. */
export const MAX_EXPORT_ENTRIES = 50_000;

// A spreadsheet runs a cell that starts like this as a formula. Some locales also read the full-width forms.
const FORMULA_START = /^[=+\-@\t\r\n＝＋－＠]/;
const NEEDS_QUOTES = /[",\r\n]/;

export const guardFormula = (cell: string): string => (FORMULA_START.test(cell) ? `'${cell}` : cell);

function field(cell: string): string {
  const safe = guardFormula(cell);
  return NEEDS_QUOTES.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv(rows: readonly (readonly string[])[]): string {
  return `\uFEFF${rows.map((row) => `${row.map(field).join(",")}\r\n`).join("")}`;
}
