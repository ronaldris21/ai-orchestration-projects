import { describe, expect, it } from "vitest";
import { activeFilters, NO_FILTERS, NONE, type ReportFilterOptions } from "./filters";

const options: ReportFilterOptions = { team: null, client: [{ id: "c1", name: "Acme Co", archived: false }], project: [], tag: [] };

describe("activeFilters", () => {
  it("is empty when nothing filters", () => {
    expect(activeFilters(NO_FILTERS, options)).toEqual([]);
  });

  it("names every filter that is on, and takes off only the one asked", () => {
    const filters = { ...NO_FILTERS, client: ["c1", NONE], billable: false, description: "call" };
    const on = activeFilters(filters, options);
    expect(on.map((f) => f.label)).toEqual(["Client: Acme Co", "Client: (No client)", "Non-billable only", "Description: call"]);
    expect(on[0]!.without).toEqual({ ...filters, client: [NONE] });
    expect(on[2]!.without).toEqual({ ...filters, billable: null });
    expect(on[3]!.without).toEqual({ ...filters, description: "" });
  });
});
