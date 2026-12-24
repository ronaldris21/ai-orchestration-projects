// The Projects list's sort and filter rules as they are written in the URL (`?sort=`, `?dir=`, `?client=`). Pure.

export const PROJECT_SORTS = ["name", "client", "tracked"] as const;
export type ProjectSort = (typeof PROJECT_SORTS)[number];
export type SortDirection = "asc" | "desc";
export type ProjectOrder = { sort: ProjectSort; dir: SortDirection };

/** The value of `?client=` that means "projects with no client". */
export const NO_CLIENT = "none";

/** Names read A to Z; time reads largest first. */
export const firstDirection = (sort: ProjectSort): SortDirection => (sort === "tracked" ? "desc" : "asc");

export function parseOrder(sort: unknown, dir: unknown): ProjectOrder {
  const by = PROJECT_SORTS.find((s) => s === sort) ?? "name";
  return { sort: by, dir: dir === "asc" || dir === "desc" ? dir : firstDirection(by) };
}

/** The URL parameters of an order; the defaults are left out. */
export function orderParams({ sort, dir }: ProjectOrder): { sort: string; dir: string } {
  return { sort: sort === "name" ? "" : sort, dir: dir === firstDirection(sort) ? "" : dir };
}

type Sortable = { name: string; clientName: string | null; trackedSeconds: number };

const byName = (a: Sortable, b: Sortable) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/** A sorted copy. Equal values fall back to the name; projects with no client come last in either direction. */
export function sortProjects<T extends Sortable>(rows: readonly T[], { sort, dir }: ProjectOrder): T[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sort === "tracked") return sign * (a.trackedSeconds - b.trackedSeconds) || byName(a, b);
    if (sort === "client") {
      if (a.clientName === null || b.clientName === null) return Number(a.clientName === null) - Number(b.clientName === null) || byName(a, b);
      return sign * a.clientName.localeCompare(b.clientName, undefined, { sensitivity: "base" }) || byName(a, b);
    }
    return sign * byName(a, b);
  });
}
