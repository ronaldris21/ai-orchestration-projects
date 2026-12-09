import { describe, expect, it } from "vitest";
import { formatPercent } from "./percent";

describe("formatPercent", () => {
  it("rounds to one decimal and drops a zero decimal", () => {
    expect(formatPercent(1, 3)).toBe("33.3%");
    expect(formatPercent(2, 3)).toBe("66.7%");
    expect(formatPercent(1, 4)).toBe("25%");
    expect(formatPercent(5, 5)).toBe("100%");
  });

  it("shows 0% for an empty total or an empty group", () => {
    expect(formatPercent(0, 0)).toBe("0%");
    expect(formatPercent(0, 10)).toBe("0%");
  });
});
