import { describe, expect, it } from "vitest";
import { guardFormula, toCsv } from "./csv";

const BOM = "\uFEFF";
const line = (...cells: string[]) => toCsv([cells]).slice(BOM.length);

describe("toCsv", () => {
  it("writes a UTF-8 BOM, commas and CRLF line ends", () => {
    expect(toCsv([["a", "b"], ["c", ""]])).toBe(`${BOM}a,b\r\nc,\r\n`);
    expect([...new TextEncoder().encode(toCsv([]))]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("quotes commas, quotes and line breaks, doubling the quotes", () => {
    expect(line("a,b", 'say "hi"', "two\nlines", "cr\rhere")).toBe('"a,b","say ""hi""","two\nlines","cr\rhere"\r\n');
  });

  it("leaves emoji and right-to-left text as they are", () => {
    expect(line("Ship it 👩‍💻", "שלום עולם", "مرحبا")).toBe("Ship it 👩‍💻,שלום עולם,مرحبا\r\n");
  });

  it.each(["=SUM(A1)", "+1", "-1", "@cmd", "\tx", "\rx", "\nx", "＝1", "＋1", "－1", "＠x"])("stops %j from running as a formula", (cell) => {
    expect(guardFormula(cell)).toBe(`'${cell}`);
    expect(line(cell)).toContain(`'${cell}`);
  });

  it("guards before quoting, so the apostrophe is inside the quotes", () => {
    expect(line('=HYPERLINK("x","y")')).toBe('"\'=HYPERLINK(""x"",""y"")"\r\n');
  });

  it("leaves a trigger that doesn't start the cell alone", () => {
    expect(line("a=1", "x-y", "me@example.test", "1:30:00", "12.5%")).toBe("a=1,x-y,me@example.test,1:30:00,12.5%\r\n");
  });
});
