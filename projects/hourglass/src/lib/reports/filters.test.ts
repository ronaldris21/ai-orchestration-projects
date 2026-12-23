import { describe, expect, it } from "vitest";
import { isFiltered, knownFilters, MAX_FILTER_IDS, NO_FILTERS, NONE, parseReportFilters, type ReportFilterOptions, type ReportFilterState } from "./filters";
import { serializeSummaryParams } from "./summary-url";

const A = "0f8b2c4e-91d3-4a57-bb6e-2c5d7e9f1a30";
const B = "ffffffff-ffff-4fff-bfff-ffffffffffff";
const PARAMS = { from: "2026-12-07", to: "2026-12-13", group: "project", sub: null } as const;

const url = (filters: ReportFilterState) => new URLSearchParams(serializeSummaryParams({ ...PARAMS, filters }));
const parsed = (query: URLSearchParams) => parseReportFilters(Object.fromEntries(query));

describe("filter state in the URL", () => {
  it("round-trips every filter next to the range and grouping", () => {
    const filters: ReportFilterState = { team: ["kX3nq8Vd0aRmT2bYwZ5cH7jL1pSfG4uE"], client: [A, NONE], project: [B], tag: [NONE, A], billable: false, description: "50% of a_b, done" };
    const query = url(filters);
    expect(query.get("from")).toBe(PARAMS.from);
    expect(query.get("group")).toBe("project");
    expect(query.get("billable")).toBe("no");
    expect(parsed(query)).toEqual(filters);
    expect(parsed(url({ ...filters, billable: true })).billable).toBe(true);
  });

  it("writes short ids, comma-separated", () => {
    const value = url({ ...NO_FILTERS, project: [A, B] }).get("project")!;
    expect(value).toMatch(/^[\w-]{22},[\w-]{22}$/);
    expect(serializeSummaryParams({ ...PARAMS, filters: { ...NO_FILTERS, project: [A, B] } })).toContain(`project=${value}`);
  });

  it("adds nothing to the URL when nothing is filtered", () => {
    expect(serializeSummaryParams({ ...PARAMS, filters: NO_FILTERS })).toBe(serializeSummaryParams(PARAMS));
    expect(parseReportFilters({})).toEqual(NO_FILTERS);
  });

  it("ignores junk: unknown billable, empty and repeated ids, null bytes, oversized values", () => {
    const many = Array.from({ length: MAX_FILTER_IDS + 5 }, (_, i) => `id-${i}`).join(",");
    const filters = parseReportFilters({ billable: "maybe", client: `,x,x,,${"y".repeat(101)}`, project: many, description: `a\u0000b${"c".repeat(5000)}` });
    expect(filters.billable).toBeNull();
    expect(filters.client).toEqual(["x"]);
    expect(filters.project).toHaveLength(MAX_FILTER_IDS);
    expect(filters.description.startsWith("abc")).toBe(true);
    expect(filters.description).toHaveLength(3000);
  });
});

describe("knownFilters", () => {
  const option = (id: string) => ({ id, name: id, archived: false });
  const options: ReportFilterOptions = { team: [option("u1")], client: [option(A)], project: [option(A)], tag: [] };
  const wanted: ReportFilterState = { team: ["u1", "u2"], client: [A, B, NONE], project: [B], tag: [NONE, A], billable: true, description: "x" };

  it("drops every id the workspace doesn't offer, keeps (none) and the other filters", () => {
    expect(knownFilters(wanted, options)).toEqual({ team: ["u1"], client: [A, NONE], project: [], tag: [NONE], billable: true, description: "x" });
  });

  it("drops the team filter when the caller gets no team list (a member)", () => {
    expect(knownFilters(wanted, { ...options, team: null }).team).toEqual([]);
  });

  it("knows whether anything is filtered", () => {
    expect(isFiltered(NO_FILTERS)).toBe(false);
    expect(isFiltered({ ...NO_FILTERS, billable: false })).toBe(true);
    expect(isFiltered({ ...NO_FILTERS, description: "a" })).toBe(true);
    expect(isFiltered({ ...NO_FILTERS, tag: [NONE] })).toBe(true);
  });
});
