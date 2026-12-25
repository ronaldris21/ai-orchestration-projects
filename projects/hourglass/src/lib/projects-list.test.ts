import { describe, expect, it } from "vitest";
import { orderParams, parseOrder, sortProjects } from "./projects-list";

const row = (name: string, clientName: string | null, trackedSeconds: number) => ({ name, clientName, trackedSeconds });
const rows = [row("beta", null, 0), row("Alpha", "Zed", 60), row("gamma", "acme", 60), row("Delta", "Acme", 7200)];
const names = (sort: unknown, dir?: unknown) => sortProjects(rows, parseOrder(sort, dir)).map((r) => r.name);

describe("sortProjects", () => {
  it("sorts by name without regard to case, both ways", () => {
    expect(names("name")).toEqual(["Alpha", "beta", "Delta", "gamma"]);
    expect(names("name", "desc")).toEqual(["gamma", "Delta", "beta", "Alpha"]);
  });

  it("sorts by client, keeping projects without one last both ways", () => {
    expect(names("client")).toEqual(["Delta", "gamma", "Alpha", "beta"]);
    expect(names("client", "desc")).toEqual(["Alpha", "Delta", "gamma", "beta"]);
  });

  it("sorts by tracked time, most first unless asked otherwise, ties by name", () => {
    expect(names("tracked")).toEqual(["Delta", "Alpha", "gamma", "beta"]);
    expect(names("tracked", "asc")).toEqual(["beta", "Alpha", "gamma", "Delta"]);
  });
});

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
