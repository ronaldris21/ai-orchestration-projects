import { describe, expect, it } from "vitest";
import { orderParams, parseOrder } from "./projects-list";

describe("order in the URL", () => {
  it("falls back to name A to Z on anything unknown", () => {
    expect(parseOrder("color", "sideways")).toEqual({ sort: "name", dir: "asc" });
  });

  it("leaves the default order out of the URL", () => {
    expect(orderParams({ sort: "name", dir: "asc" })).toEqual({ sort: null, dir: null });
    expect(orderParams({ sort: "tracked", dir: "desc" })).toEqual({ sort: "tracked", dir: null });
    expect(orderParams({ sort: "name", dir: "desc" })).toEqual({ sort: "name", dir: "desc" });
  });
});
