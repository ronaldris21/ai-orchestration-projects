/** RFC 4180 CSV for spreadsheets (CLK-23). The BOM is what makes Excel read the file as UTF-8. */

/** The most entries one export holds: several years of a small team, and well inside the statement limit. */
export const MAX_EXPORT_ENTRIES = 50_000;

// A spreadsheet runs a cell that starts like this as a formula; some locales also read the full-width forms. Where ";"
// is the list separator, a ";" or a line break inside a value starts a cell too, quoted or not. So the two places are the
// start of the value and after such a break, past any quotes, which an empty quoted part would swallow.
const FORMULA_START = /^(?=[=+\-@\t\r\n＝＋－＠])|(?<=[;\r\n])(?="*[=+\-@\t＝＋－＠])/g;
const NEEDS_QUOTES = /[",\r\n]/;

export const guardFormula = (cell: string): string => cell.replace(FORMULA_START, "'");

function field(cell: string): string {
  const safe = guardFormula(cell);
  return NEEDS_QUOTES.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** What a file starts with: the BOM. */
export const CSV_START = "\uFEFF";

export const csvLine = (row: readonly string[]): string => `${row.map(field).join(",")}\r\n`;

/** The whole file as one string. A download is written line by line instead (src/server/export/send-file.ts). */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return CSV_START + rows.map(csvLine).join("");
}
