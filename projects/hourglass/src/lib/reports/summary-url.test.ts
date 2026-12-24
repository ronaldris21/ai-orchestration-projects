import { describe, expect, it } from "vitest";
import { parseSummaryParams, serializeSummaryParams, type SummaryParams, parsePage } from "./summary-url";

const DEFAULTS = { from: "2026-12-07", to: "2026-12-13" };

describe("parseSummaryParams", () => {
  it("uses the default range and group by project when the URL is empty", () => {
    expect(parseSummaryParams({}, DEFAULTS)).toEqual({ ...DEFAULTS, group: "project", sub: null });
  });

  it("reads a full URL", () => {
    expect(parseSummaryParams({ from: "2026-11-01", to: "2026-11-30", group: "client", sub: "user" }, DEFAULTS)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
      group: "client",
      sub: "user",
    });
  });

  it("accepts a one-day range", () => {
    expect(parseSummaryParams({ from: "2026-11-05", to: "2026-11-05" }, DEFAULTS)).toMatchObject({ from: "2026-11-05", to: "2026-11-05" });
  });

  it("takes the first value of a repeated key", () => {
    expect(parseSummaryParams({ group: ["user", "client"], sub: ["description", "user"] }, DEFAULTS)).toMatchObject({ group: "user", sub: "description" });
  });

  it.each([
    ["not a date", { from: "yesterday", to: "2026-11-30" }],
    ["an impossible date", { from: "2026-02-30", to: "2026-03-05" }],
    ["a missing end", { from: "2026-11-01" }],
    ["a missing start", { to: "2026-11-30" }],
    ["an end before the start", { from: "2026-11-30", to: "2026-11-01" }],
    ["a year before 2000", { from: "1999-12-31", to: "2026-01-01" }],
    ["a year after 2100", { from: "2026-01-01", to: "2101-01-01" }],
  ])("falls back to the default range for %s", (_name, raw) => {
    expect(parseSummaryParams(raw, DEFAULTS)).toMatchObject(DEFAULTS);
  });

  it("falls back to project for an unknown group, and drops an unknown sub-group", () => {
    expect(parseSummaryParams({ group: "task", sub: "week" }, DEFAULTS)).toMatchObject({ group: "project", sub: null });
  });

  it("accepts tag as a group and as a sub-group", () => {
    expect(parseSummaryParams({ group: "tag", sub: "project" }, DEFAULTS)).toMatchObject({ group: "tag", sub: "project" });
    expect(parseSummaryParams({ group: "user", sub: "tag" }, DEFAULTS)).toMatchObject({ group: "user", sub: "tag" });
  });

  it("drops a sub-group equal to the group", () => {
    expect(parseSummaryParams({ group: "user", sub: "user" }, DEFAULTS)).toMatchObject({ group: "user", sub: null });
  });

  it("allows description only as a sub-group", () => {
    expect(parseSummaryParams({ group: "description", sub: "client" }, DEFAULTS)).toMatchObject({ group: "project", sub: "client" });
  });
});

describe("serializeSummaryParams", () => {
  it("writes the canonical query, with sub only when set", () => {
    const p: SummaryParams = { from: "2026-12-07", to: "2026-12-13", group: "project", sub: null };
    expect(serializeSummaryParams(p)).toBe("from=2026-12-07&to=2026-12-13&group=project");
    expect(serializeSummaryParams({ ...p, group: "client", sub: "user" })).toBe("from=2026-12-07&to=2026-12-13&group=client&sub=user");
  });

  it("round-trips through parse", () => {
    const p: SummaryParams = { from: "2026-01-01", to: "2026-12-31", group: "user", sub: "description" };
    const raw = Object.fromEntries(new URLSearchParams(serializeSummaryParams(p)));
    expect(parseSummaryParams(raw, DEFAULTS)).toEqual(p);
  });
});

describe("parsePage", () => {
  it("reads a whole page number", () => {
    expect(parsePage("1")).toBe(1);
    expect(parsePage("37")).toBe(37);
    expect(parsePage(["4", "9"])).toBe(4);
  });

  it.each([undefined, "", "0", "-2", "1.5", "2e3", " 3", "abc", "1000000000000"])("falls back to page 1 for %j", (value) => {
    expect(parsePage(value)).toBe(1);
  });
});
