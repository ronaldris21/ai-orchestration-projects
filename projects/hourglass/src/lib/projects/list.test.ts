import { describe, expect, it } from "vitest";
import { parseProjectSort, sortProjects } from "./list";

const rows = [
  { name: "beta", clientName: "Zed", trackedSeconds: 10 },
  { name: "Alpha", clientName: null, trackedSeconds: 0 },
  { name: "Gamma", clientName: "Acme", trackedSeconds: 10 },
];
const names = (key: "name" | "client" | "tracked", dir: "asc" | "desc") => sortProjects(rows, { key, dir }).map((r) => r.name);

describe("parseProjectSort", () => {
  it("falls back to name A to Z and starts tracked at the most time", () => {
    expect(parseProjectSort(undefined, undefined)).toEqual({ key: "name", dir: "asc" });
    expect(parseProjectSort("nonsense", "sideways")).toEqual({ key: "name", dir: "asc" });
    expect(parseProjectSort("tracked", undefined)).toEqual({ key: "tracked", dir: "desc" });
    expect(parseProjectSort(["client", "name"], "desc")).toEqual({ key: "client", dir: "desc" });
  });
});

describe("sortProjects", () => {
  it("sorts names without regard to case", () => {
    expect(names("name", "asc")).toEqual(["Alpha", "beta", "Gamma"]);
    expect(names("name", "desc")).toEqual(["Gamma", "beta", "Alpha"]);
  });

  it("sorts by client, keeping projects without one last either way", () => {
    expect(names("client", "asc")).toEqual(["Gamma", "beta", "Alpha"]);
    expect(names("client", "desc")).toEqual(["beta", "Gamma", "Alpha"]);
  });

  it("sorts by tracked time and breaks ties by name", () => {
    expect(names("tracked", "desc")).toEqual(["beta", "Gamma", "Alpha"]);
    expect(names("tracked", "asc")).toEqual(["Alpha", "beta", "Gamma"]);
  });
});
