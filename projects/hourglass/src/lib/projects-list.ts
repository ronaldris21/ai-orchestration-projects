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
