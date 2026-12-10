import { describe, expect, it } from "vitest";
import { formatPercent } from "./percent";

describe("formatPercent", () => {
  it("rounds to one decimal", () => {
    expect(formatPercent(1, 3)).toBe("33.3%");
    expect(formatPercent(2, 3)).toBe("66.7%");
  });

  it("keeps the decimal on a whole-number result so the column lines up", () => {
    expect(formatPercent(1, 4)).toBe("25.0%");
    expect(formatPercent(1, 5)).toBe("20.0%");
    expect(formatPercent(5, 5)).toBe("100.0%");
  });

  it("shows 0.0% for an empty total or an empty group", () => {
    expect(formatPercent(0, 0)).toBe("0.0%");
    expect(formatPercent(0, 10)).toBe("0.0%");
  });

  it("shows a value that rounds to a whole number with its decimal", () => {
    expect(formatPercent(1999, 10000)).toBe("20.0%");
    expect(formatPercent(1, 2000)).toBe("0.1%");
  });
});
