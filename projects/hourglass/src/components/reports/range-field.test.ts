// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createFormatter, DEFAULT_PREFERENCES } from "@/lib/format";
import { rangeLabel } from "./range-field";

describe("rangeLabel", () => {
  it("leaves the year off a range of this year, also on 31 December far east of Greenwich", () => {
    const fmt = createFormatter({ ...DEFAULT_PREFERENCES, timeZone: "Pacific/Auckland" });
    expect(rangeLabel(fmt, { from: "2026-12-28", to: "2026-12-31", today: "2026-12-31" })).toBe("Dec 28 – Dec 31");
  });
});
