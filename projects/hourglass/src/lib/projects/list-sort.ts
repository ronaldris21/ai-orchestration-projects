/** How the project list is ordered. Pure: the URL (`?sort=tracked&dir=asc`) is the only state. */
export const PROJECT_SORTS = ["name", "client", "tracked"] as const;
export type ProjectSort = (typeof PROJECT_SORTS)[number];
export type SortDirection = "asc" | "desc";
export type ProjectOrder = { sort: ProjectSort; dir: SortDirection };

type Sortable = { name: string; clientName: string | null; trackedSeconds: number };

/** Names read A to Z; time reads most first, because that is what someone sorting by time is looking for. */
export const firstDirection = (sort: ProjectSort): SortDirection => (sort === "tracked" ? "desc" : "asc");

export function parseProjectOrder(raw: { sort?: unknown; dir?: unknown }): ProjectOrder {
  const sort = PROJECT_SORTS.find((s) => s === raw.sort) ?? "name";
  const dir = raw.dir === "asc" || raw.dir === "desc" ? raw.dir : firstDirection(sort);
  return { sort, dir };
}

const byText = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });

const COMPARE: Record<ProjectSort, (a: Sortable, b: Sortable) => number> = {
  name: (a, b) => byText(a.name, b.name),
  client: (a, b) => byText(a.clientName ?? "", b.clientName ?? ""),
  tracked: (a, b) => a.trackedSeconds - b.trackedSeconds,
};

/** Ties go by name, A to Z. Projects without a client come after every client, in either direction. */
export function sortProjects<T extends Sortable>(rows: T[], { sort, dir }: ProjectOrder): T[] {
  const sign = dir === "asc" ? 1 : -1;
  const clientless = (row: T) => Number(sort === "client" && row.clientName === null);
  return [...rows].sort((a, b) => clientless(a) - clientless(b) || sign * COMPARE[sort](a, b) || byText(a.name, b.name));
}
