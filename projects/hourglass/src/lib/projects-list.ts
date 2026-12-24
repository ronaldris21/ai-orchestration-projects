// The order of the Projects list. The URL (`?sort=`, `?dir=`) is the source of truth; anything else falls back to
// name A–Z.

export const SORT_KEYS = ["name", "client", "tracked"] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type SortDir = "asc" | "desc";
export type ProjectSort = { key: SortKey; dir: SortDir };

/** The direction a column sorts first: names from A, time from the most. */
export const FIRST_DIR: Record<SortKey, SortDir> = { name: "asc", client: "asc", tracked: "desc" };

export function parseSort(sort: unknown, dir: unknown): ProjectSort {
  const key = SORT_KEYS.find((k) => k === sort) ?? "name";
  return { key, dir: dir === "asc" || dir === "desc" ? dir : FIRST_DIR[key] };
}

/** What a header click asks for: the column's first direction, or the other one when it already sorts. */
export function nextSort(current: ProjectSort, key: SortKey): ProjectSort {
  if (current.key !== key) return { key, dir: FIRST_DIR[key] };
  return { key, dir: current.dir === "asc" ? "desc" : "asc" };
}

/** The URL parameters of a sort; the default order leaves none. */
export function sortParams({ key, dir }: ProjectSort): { sort: string; dir: string } {
  return { sort: key === "name" && dir === "asc" ? "" : key, dir: dir === FIRST_DIR[key] ? "" : dir };
}

type Sortable = { name: string; clientName: string | null; trackedSeconds: number };

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

const COMPARE: Record<SortKey, (a: Sortable, b: Sortable) => number> = {
  name: (a, b) => byText(a.name, b.name),
  client: (a, b) => byText(a.clientName ?? "", b.clientName ?? ""),
  tracked: (a, b) => a.trackedSeconds - b.trackedSeconds,
};

/** A sorted copy. Ties go by name; projects without a client stay after those with one, in both directions. */
export function sortProjects<T extends Sortable>(rows: readonly T[], { key, dir }: ProjectSort): T[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const missing = key === "client" ? Number(a.clientName === null) - Number(b.clientName === null) : 0;
    return missing || sign * COMPARE[key](a, b) || byText(a.name, b.name);
  });
}
