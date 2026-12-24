import { describe, expect, it } from "vitest";
import { boundedDate, line, multiline, stripControls } from "./input";

const BAD = ["a\u0000b", "a\u0001b", "a\u001bb", "a\u007fb", "a\u009fb"];

describe("line", () => {
  it("takes text up to the limit and nothing with a control character, tabs and newlines included", () => {
    expect(line(3).safeParse("abc").success).toBe(true);
    expect(line(3).safeParse("abcd").success).toBe(false);
    for (const value of [...BAD, "a\tb", "a\nb"]) expect(line(10).safeParse(value).success).toBe(false);
  });
});

describe("multiline", () => {
  it("keeps tabs and newlines, refuses every other control character", () => {
    expect(multiline(20).safeParse("a\tb\r\nc").success).toBe(true);
    for (const value of BAD) expect(multiline(10).safeParse(value).success).toBe(false);
  });

  it("stripControls leaves exactly what multiline accepts", () => {
    expect(stripControls("a\u0001\tb\n\u009fc")).toBe("a\tb\nc");
  });
});

it("boundedDate includes both bounds and nothing outside them", () => {
  const schema = boundedDate(new Date(1000), new Date(2000), "out");
  expect([999, 1000, 2000, 2001].map((t) => schema.safeParse(new Date(t)).success)).toEqual([false, true, true, false]);
});
