import { describe, expect, it } from "vitest";
import { NO_FILTERS } from "./filters";
import { parseWeeklyParams, serializeWeeklyParams, type WeeklyParams } from "./weekly-url";

const TODAY = "2026-12-09";
const DEFAULTS: WeeklyParams = { from: TODAY, to: "2026-12-15", group: "project", sub: null, idle: false, filters: NO_FILTERS };

describe("parseWeeklyParams", () => {
  it("asks for today's week by project when the URL is empty", () => {
    expect(parseWeeklyParams({}, TODAY)).toEqual(DEFAULTS);
  });

  it("reads the week, the grouping, the filters and the members toggle", () => {
    const raw = { from: "2026-11-02", to: "2026-11-08", group: "user", idle: "1", billable: "yes" };
    expect(parseWeeklyParams(raw, TODAY)).toEqual({ from: "2026-11-02", to: "2026-11-08", group: "user", sub: null, idle: true, filters: { ...NO_FILTERS, billable: true } });
  });

  it("groups by project for a grouping the grid doesn't have", () => {
    for (const group of ["client", "tag", "nonsense"]) expect(parseWeeklyParams({ group }, TODAY).group).toBe("project");
  });

  it("falls back to today's week for a range that isn't one", () => {
    expect(parseWeeklyParams({ from: "2026-02-30", to: "2026-03-05" }, TODAY)).toEqual(DEFAULTS);
  });
});

describe("serializeWeeklyParams", () => {
  it("round-trips through parse", () => {
    const params: WeeklyParams = { from: "2026-11-02", to: "2026-11-08", group: "user", sub: null, idle: true, filters: { ...NO_FILTERS, description: "call" } };
    const query = serializeWeeklyParams(params);
    expect(query).toBe("from=2026-11-02&to=2026-11-08&group=user&description=call&idle=1");
    expect(parseWeeklyParams(Object.fromEntries(new URLSearchParams(query)), TODAY)).toEqual(params);
  });

  it("leaves the members toggle out while it is off", () => {
    expect(serializeWeeklyParams(DEFAULTS)).toBe("from=2026-12-09&to=2026-12-15&group=project");
  });

  it("keeps the week on screen at either end of the supported years, where it runs past them", () => {
    for (const [from, to, day] of [
      ["1999-12-27", "2000-01-02", "2000-01-02"],
      ["2100-12-27", "2101-01-02", "2100-12-27"],
    ] as const) {
      const query = serializeWeeklyParams({ ...DEFAULTS, from, to });
      expect(parseWeeklyParams(Object.fromEntries(new URLSearchParams(query)), TODAY)).toMatchObject({ from: day, to: day });
    }
  });
});
