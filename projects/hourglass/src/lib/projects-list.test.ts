import { describe, expect, it } from "vitest";
import { nextSort, parseSort, sortParams, sortProjects } from "./projects-list";

const row = (name: string, clientName: string | null, trackedSeconds: number) => ({ name, clientName, trackedSeconds });
const rows = [row("beta", "Zeta", 60), row("Alpha", null, 7200), row("gamma 10", "acme", 0), row("gamma 2", "acme", 0)];
const names = (sort: unknown, dir?: unknown) => sortProjects(rows, parseSort(sort, dir)).map((r) => r.name);

describe("sortProjects", () => {
  it("sorts by name without regard to case, numbers as numbers", () => {
    expect(names(undefined)).toEqual(["Alpha", "beta", "gamma 2", "gamma 10"]);
  });

  it("sorts by client with no client last in both directions, ties by name", () => {
    expect(names("client")).toEqual(["gamma 2", "gamma 10", "beta", "Alpha"]);
    expect(names("client", "desc")).toEqual(["beta", "gamma 2", "gamma 10", "Alpha"]);
  });

  it("puts the most tracked time first unless asked otherwise", () => {
    expect(names("tracked")).toEqual(["Alpha", "beta", "gamma 2", "gamma 10"]);
    expect(names("tracked", "asc")).toEqual(["gamma 2", "gamma 10", "beta", "Alpha"]);
  });
});

describe("sort in the URL", () => {
  it("falls back to name A to Z for anything it does not know", () => {
    expect(parseSort("secret", "sideways")).toEqual({ key: "name", dir: "asc" });
  });

  it("flips a column that already sorts and leaves the default order out of the URL", () => {
    const tracked = nextSort({ key: "name", dir: "asc" }, "tracked");
    expect(tracked).toEqual({ key: "tracked", dir: "desc" });
    expect(sortParams(tracked)).toEqual({ sort: "tracked", dir: "" });
    expect(sortParams(nextSort(tracked, "tracked"))).toEqual({ sort: "tracked", dir: "asc" });
    expect(sortParams({ key: "name", dir: "asc" })).toEqual({ sort: "", dir: "" });
  });
});
