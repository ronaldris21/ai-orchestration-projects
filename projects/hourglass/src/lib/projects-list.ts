/** The order of the projects list, kept in the URL as `?sort=` and `?dir=`. */

export const PROJECT_SORTS = ["name", "client", "tracked"] as const;
export type ProjectSort = (typeof PROJECT_SORTS)[number];
export type SortDir = "asc" | "desc";
export type ProjectOrder = { sort: ProjectSort; dir: SortDir };

/** Names start at A; tracked time starts with the most. */
export const defaultDir = (sort: ProjectSort): SortDir => (sort === "tracked" ? "desc" : "asc");

export function parseOrder(sort: unknown, dir: unknown): ProjectOrder {
  const known = PROJECT_SORTS.find((s) => s === sort) ?? "name";
  return { sort: known, dir: dir === "asc" || dir === "desc" ? dir : defaultDir(known) };
}

/** The URL parameters of an order; the default order leaves the URL clean. */
export function orderParams({ sort, dir }: ProjectOrder): { sort: string | null; dir: string | null } {
  const usual = dir === defaultDir(sort);
  return { sort: sort === "name" && usual ? null : sort, dir: usual ? null : dir };
}

type Sortable = { name: string; clientName: string | null; trackedSeconds: number };

const byName = (a: Sortable, b: Sortable) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });

const COMPARE: Record<ProjectSort, (a: Sortable, b: Sortable) => number> = {
  name: byName,
  client: (a, b) => (a.clientName ?? "").localeCompare(b.clientName ?? "", "en", { sensitivity: "base" }),
  tracked: (a, b) => a.trackedSeconds - b.trackedSeconds,
};

/** Ties go by name. Projects without a client come last whichever way the client column is sorted. */
export function sortProjects<T extends Sortable>(rows: readonly T[], { sort, dir }: ProjectOrder): T[] {
  const sign = dir === "asc" ? 1 : -1;
  const last = (row: T) => (sort === "client" && row.clientName === null ? 1 : 0);
  return [...rows].sort((a, b) => last(a) - last(b) || sign * COMPARE[sort](a, b) || byName(a, b));
}
