import { describe, expect, it } from "vitest";
import { activeFilters } from "./filter-chips";
import { NO_FILTERS, NONE, type ReportFilterOptions } from "./filters";

const options: ReportFilterOptions = { team: null, client: [{ id: "c1", name: "Acme Co", archived: false }], project: [], tag: [] };

describe("activeFilters", () => {
  it("is empty without filters", () => {
    expect(activeFilters(NO_FILTERS, options)).toEqual([]);
  });

  it("names each filter and gives what remains without it", () => {
    const filters = { ...NO_FILTERS, client: ["c1", NONE], billable: false, description: "call" };
    const chips = activeFilters(filters, options);
    expect(chips.map((c) => c.text)).toEqual(["Client: Acme Co", "Client: none", "Non-billable only", "Description: call"]);
    expect(chips[0]!.without).toEqual({ ...filters, client: [NONE] });
    expect(chips[2]!.without).toEqual({ ...filters, billable: null });
    expect(chips[3]!.without).toEqual({ ...filters, description: "" });
  });
});
