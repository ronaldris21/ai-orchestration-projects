import { describe, expect, it } from "vitest";
import { applyPick, billableAfterPick, createCandidate, filterTags, groupProjects, projectItems, type ProjectOption } from "./picker-options";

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

describe("billableAfterPick", () => {
  const billable = project("Retainer", "Acme", { billableByDefault: true });
  const unbilled = project("Internal", null, { billableByDefault: false });

  it("takes the project's default on an entry that had none and whose $ the user hasn't toggled", () => {
    expect(billableAfterPick({ current: false, touched: false, hadProject: false, project: billable })).toBe(true);
    expect(billableAfterPick({ current: true, touched: false, hadProject: false, project: unbilled })).toBe(false);
  });

  it("keeps $ when the entry already had a project", () => {
    expect(billableAfterPick({ current: false, touched: false, hadProject: true, project: billable })).toBe(false);
    expect(billableAfterPick({ current: true, touched: false, hadProject: true, project: unbilled })).toBe(true);
  });

  it("keeps $ as the user left it once they toggled it", () => {
    expect(billableAfterPick({ current: false, touched: true, hadProject: false, project: billable })).toBe(false);
    expect(billableAfterPick({ current: true, touched: true, hadProject: false, project: unbilled })).toBe(true);
  });

  it("keeps $ when the project is cleared", () => {
    expect(billableAfterPick({ current: true, touched: false, hadProject: true, project: null })).toBe(true);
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

  it("sends $ with the project once the user toggled it, and keeps their value", () => {
    const r = applyPick(cur, { project: billable }, true);
    expect(r?.state.billable).toBe(false);
    expect(r?.patch).toEqual({ projectId: billable.id, billable: false });
  });

  it("leaves $ unsent when the entry already had a project: the server keeps it", () => {
    const had = { ...cur, project: { id: "p0", name: "Audit", color: "#2563eb", clientName: null } };
    const r = applyPick(had, { project: billable }, true);
    expect(r?.state.billable).toBe(false);
    expect(r?.patch).toEqual({ projectId: billable.id });
  });

  it("sets tags without touching the project or $", () => {
    const r = applyPick({ ...cur, billable: true }, { tags: [{ id: "t1", name: "Urgent" }] }, false);
    expect(r?.state.billable).toBe(true);
    expect(r?.patch).toEqual({ tagIds: ["t1"] });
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
