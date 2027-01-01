import { describe, expect, it } from "vitest";
import { applyPick, createCandidate, filterTags, groupProjects, projectItems, type ProjectOption } from "./picker-options";

const project = (name: string, clientName: string | null, extra: Partial<ProjectOption> = {}): ProjectOption => ({
  id: `${clientName ?? "none"}-${name}`,
  name,
  color: "#2563eb",
  clientId: clientName,
  clientName,
  billableByDefault: false,
  ...extra,
});

const catalog = [
  project("Website redesign", "Northwind"),
  project("Audit", "Acme"),
  project("Internal", null),
  project("Brand refresh", "Acme"),
  project("Retainer", "northwind"),
];

describe("groupProjects", () => {
  it("groups by client, clients A to Z, projects A to Z, and puts No client last", () => {
    const groups = groupProjects(catalog, "");
    expect(groups.map((g) => [g.label, g.projects.map((p) => p.name)])).toEqual([
      ["Acme", ["Audit", "Brand refresh"]],
      ["Northwind", ["Retainer", "Website redesign"]],
      ["No client", ["Internal"]],
    ]);
  });

  it("matches the project name, ignoring case and surrounding spaces", () => {
    const groups = groupProjects(catalog, "  BRAND ");
    expect(groups.map((g) => g.projects.map((p) => p.name))).toEqual([["Brand refresh"]]);
  });

  it("matches the client name and then lists all of that client's projects", () => {
    const groups = groupProjects(catalog, "acme");
    expect(groups.map((g) => [g.label, g.projects.map((p) => p.name)])).toEqual([["Acme", ["Audit", "Brand refresh"]]]);
  });

  it("matches the words No client to the projects without a client", () => {
    expect(groupProjects(catalog, "no cli").map((g) => g.label)).toEqual(["No client"]);
  });

  it("returns nothing when nothing matches", () => {
    expect(groupProjects(catalog, "zzz")).toEqual([]);
  });
});

describe("projectItems", () => {
  it("starts with No project, then the projects in group order", () => {
    const names = projectItems(catalog, "", { canCreate: true }).map((i) => (i.kind === "project" ? i.project.name : i.kind));
    expect(names).toEqual(["none", "Audit", "Brand refresh", "Retainer", "Website redesign", "Internal"]);
  });

  it("ends with Create when the typed name is new", () => {
    const items = projectItems(catalog, "Au", { canCreate: true });
    expect(items.map((i) => (i.kind === "project" ? i.project.name : i.kind))).toEqual(["Audit", "create"]);
    expect(items.at(-1)).toEqual({ kind: "create", name: "Au" });
  });

  it("hides No project while a search is typed, and Create when the caller can't create or the name exists", () => {
    expect(projectItems(catalog, "Audit", { canCreate: true }).map((i) => i.kind)).toEqual(["project"]);
    expect(projectItems(catalog, "Au", { canCreate: false }).map((i) => i.kind)).toEqual(["project"]);
    expect(projectItems(catalog, "", { canCreate: true }).map((i) => i.kind)).not.toContain("create");
  });
});

describe("filterTags", () => {
  const tags = [
    { id: "1", name: "Urgent" },
    { id: "2", name: "design" },
    { id: "3", name: "Billable" },
  ];

  it("lists tags A to Z, case-insensitively", () => {
    expect(filterTags(tags, "").map((t) => t.name)).toEqual(["Billable", "design", "Urgent"]);
  });

  it("matches a part of the name", () => {
    expect(filterTags(tags, "gen").map((t) => t.name)).toEqual(["Urgent"]);
  });
});

describe("createCandidate", () => {
  const existing = [{ name: "Urgent" }, { name: "Design" }];

  it("offers the trimmed typed name", () => {
    expect(createCandidate("  Review ", existing)).toBe("Review");
  });

  it("offers nothing for an empty name or a name that exists, whatever its case", () => {
    expect(createCandidate("   ", existing)).toBeNull();
    expect(createCandidate("urgent", existing)).toBeNull();
  });
});

describe("applyPick", () => {
  const billable = project("Retainer", "Acme", { billableByDefault: true });
  const cur = { project: null, tags: [], billable: false };

  it("sets the project, turns $ on from its default and saves only the project", () => {
    const r = applyPick(cur, { project: billable }, false);
    expect(r?.state).toEqual({ project: { id: billable.id, name: "Retainer", color: "#2563eb", clientName: "Acme" }, tags: [], billable: true });
    expect(r?.patch).toEqual({ projectId: billable.id });
  });

  it("keeps a draft's clicked $ over the pick, and never puts it in the patch (CLK-159)", () => {
    const r = applyPick(cur, { project: billable }, true);
    expect(r?.state.billable).toBe(false);
    expect(r?.patch).toEqual({ projectId: billable.id });
  });

  it("turns $ on only for an entry that had no project (CLK-159)", () => {
    const had = { ...cur, project: { id: "p0", name: "Audit", color: "#2563eb", clientName: null } };
    expect(applyPick(had, { project: billable }, false)?.state.billable).toBe(false);
  });

  it("sets tags without touching the project or $", () => {
    const r = applyPick({ ...cur, billable: true }, { tags: [{ id: "t1", name: "Urgent" }] }, false);
    expect(r?.state.billable).toBe(true);
    expect(r?.patch).toEqual({ tags: { add: ["t1"], remove: [] } });
  });

  it("saves what a tag pick added and removed, not the list the tab shows (CLK-433)", () => {
    const [kept, dropped, added] = [{ id: "t1", name: "Kept" }, { id: "t2", name: "Dropped" }, { id: "t3", name: "Added" }];
    const r = applyPick({ ...cur, tags: [kept, dropped] }, { tags: [kept, added] }, false);
    expect(r?.state.tags).toEqual([kept, added]);
    expect(r?.patch).toEqual({ tags: { add: ["t3"], remove: ["t2"] } });
  });

  it("saves nothing about tags when the same ones are picked", () => {
    const urgent = { id: "t1", name: "Urgent" };
    expect(applyPick({ ...cur, tags: [urgent] }, { tags: [urgent] }, false)).toBeNull();
  });

  it("answers null when the picked project is the one already set", () => {
    const set = applyPick(cur, { project: billable }, false)!.state;
    expect(applyPick(set, { project: billable }, false)).toBeNull();
  });

  it("clears the project with null and keeps $", () => {
    const set = applyPick(cur, { project: billable }, false)!.state;
    const r = applyPick(set, { project: null }, false);
    expect(r?.state).toEqual({ project: null, tags: [], billable: true });
    expect(r?.patch).toEqual({ projectId: null });
  });
});
