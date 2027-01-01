import { describe, expect, it } from "vitest";
import { foldedLast, MAX_DESCRIPTION_ROWS, otherLabel, rowKey } from "./summary-cap";

describe("the folded row of a capped group", () => {
  it("shows up to 50 descriptions by name", () => {
    expect(MAX_DESCRIPTION_ROWS).toBe(50);
  });

  it("says how many entries it holds", () => {
    expect(otherLabel(1)).toBe("Other (1 entry)");
    expect(otherLabel(2)).toBe("Other (2 entries)");
    expect(otherLabel(29_700)).toBe("Other (29,700 entries)");
  });

  it("has a key of its own, whatever a description says", () => {
    const keys = [{ key: null, folded: 3 }, { key: null }, { key: "other" }, { key: "none" }, { key: "Other (3 entries)" }].map(rowKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("sorts after every named row", () => {
    const rows = [{ key: null, folded: 9 }, { key: "a" }, { key: null }];
    expect(rows.sort(foldedLast).map(rowKey)).toEqual(["key:a", "none", "other"]);
  });
});
