import { describe, expect, it } from "vitest";
import { parseProjectOrder, sortProjects } from "./list-sort";

const row = (name: string, clientName: string | null, trackedSeconds: number) => ({ name, clientName, trackedSeconds });
const rows = [row("beta", "Globex", 60), row("Alpha", null, 0), row("gamma", "Acme", 3600), row("Delta", "Acme", 0)];
const names = (order: Parameters<typeof sortProjects>[1]) => sortProjects(rows, order).map((r) => r.name);

describe("parseProjectOrder", () => {
  it("defaults to name A to Z, and to the most time first for tracked", () => {
    expect(parseProjectOrder({})).toEqual({ sort: "name", dir: "asc" });
    expect(parseProjectOrder({ sort: "tracked" })).toEqual({ sort: "tracked", dir: "desc" });
    expect(parseProjectOrder({ sort: "client", dir: "desc" })).toEqual({ sort: "client", dir: "desc" });
  });

  it("ignores anything it does not know", () => {
    expect(parseProjectOrder({ sort: "color", dir: "sideways" })).toEqual({ sort: "name", dir: "asc" });
    expect(parseProjectOrder({ sort: ["tracked"] })).toEqual({ sort: "name", dir: "asc" });
  });
});

describe("sortProjects", () => {
  it("sorts by name without regard to case", () => {
    expect(names({ sort: "name", dir: "asc" })).toEqual(["Alpha", "beta", "Delta", "gamma"]);
    expect(names({ sort: "name", dir: "desc" })).toEqual(["gamma", "Delta", "beta", "Alpha"]);
  });

  it("keeps projects without a client last in both directions, and breaks ties by name", () => {
    expect(names({ sort: "client", dir: "asc" })).toEqual(["Delta", "gamma", "beta", "Alpha"]);
    expect(names({ sort: "client", dir: "desc" })).toEqual(["beta", "Delta", "gamma", "Alpha"]);
  });

  it("sorts by tracked time", () => {
    expect(names({ sort: "tracked", dir: "desc" })).toEqual(["gamma", "beta", "Alpha", "Delta"]);
    expect(names({ sort: "tracked", dir: "asc" })).toEqual(["Alpha", "Delta", "beta", "gamma"]);
  });

  it("leaves the given list alone", () => {
    sortProjects(rows, { sort: "tracked", dir: "desc" });
    expect(rows[0]!.name).toBe("beta");
  });
});
