import { expect, it } from "vitest";
import { chipText } from "./entry-stack";

// The chip has 22 px for its text. In the Mac's 12 px semibold system font "+88", the widest of two digits, is 24.0 px,
// and 22.2 px set tight; in 10 px set tight it is 18.9. The browser test in calendar.spec.ts measures the drawn text.
it("writes a chip's number small from two digits on, and stops counting at 99", () => {
  expect(chipText(1)).toEqual({ text: "+1", small: false });
  expect(chipText(9)).toEqual({ text: "+9", small: false });
  expect(chipText(10)).toEqual({ text: "+10", small: true });
  expect(chipText(99)).toEqual({ text: "+99", small: true });
  expect(chipText(100)).toEqual({ text: "99+", small: true });
});
