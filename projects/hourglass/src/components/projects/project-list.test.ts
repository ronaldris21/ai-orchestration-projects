import { describe, expect, it } from "vitest";
import { orderParams, parseOrder, sortProjects } from "./project-list";

const row = (name: string, clientName: string | null, trackedSeconds: number) => ({ name, clientName, trackedSeconds });
const rows = [row("beta", "Zeta", 10), row("Alpha", null, 30), row("gamma", "acme", 0), row("delta", "Acme", 30)];
const names = (order: Parameters<typeof sortProjects>[1]) => sortProjects(rows, order).map((r) => r.name);

describe("project list order", () => {
  it("sorts by name ignoring case, both ways", () => {
    expect(names({ sort: "name", dir: "asc" })).toEqual(["Alpha", "beta", "delta", "gamma"]);
    expect(names({ sort: "name", dir: "desc" })).toEqual(["gamma", "delta", "beta", "Alpha"]);
  });

  it("sorts by client with no client last either way, and by name inside a client", () => {
    expect(names({ sort: "client", dir: "asc" })).toEqual(["delta", "gamma", "beta", "Alpha"]);
    expect(names({ sort: "client", dir: "desc" })).toEqual(["beta", "delta", "gamma", "Alpha"]);
  });

  it("sorts by tracked time, ties by name", () => {
    expect(names({ sort: "tracked", dir: "desc" })).toEqual(["Alpha", "delta", "beta", "gamma"]);
    expect(names({ sort: "tracked", dir: "asc" })).toEqual(["gamma", "beta", "Alpha", "delta"]);
  });

  it("reads the URL leniently and writes only what differs from the default", () => {
    expect(parseOrder(undefined, undefined)).toEqual({ sort: "name", dir: "asc" });
    expect(parseOrder("tracked", undefined)).toEqual({ sort: "tracked", dir: "desc" });
    expect(parseOrder("nope", "up")).toEqual({ sort: "name", dir: "asc" });
    expect(orderParams({ sort: "name", dir: "asc" })).toEqual({ sort: "", dir: "" });
    expect(orderParams({ sort: "tracked", dir: "asc" })).toEqual({ sort: "tracked", dir: "asc" });
  });
});
