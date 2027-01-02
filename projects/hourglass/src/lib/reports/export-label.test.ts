import { describe, expect, it } from "vitest";
import { exportLabel } from "./export-label";

describe("exportLabel", () => {
  it("says how many entries the detailed file holds", () => {
    expect(exportLabel("detailed", 1240)).toBe("Export all 1,240 entries");
    expect(exportLabel("detailed", 50_001)).toBe("Export all 50,001 entries");
    expect(exportLabel("detailed", 2)).toBe("Export all 2 entries");
  });

  it("counts groups where the file holds groups", () => {
    expect(exportLabel("summary", 12)).toBe("Export all 12 groups");
    expect(exportLabel("weekly", 1_000)).toBe("Export all 1,000 groups");
  });

  it("drops 'all' for a single one", () => {
    expect(exportLabel("detailed", 1)).toBe("Export 1 entry");
    expect(exportLabel("summary", 1)).toBe("Export 1 group");
    expect(exportLabel("weekly", 1)).toBe("Export 1 group");
  });
});
