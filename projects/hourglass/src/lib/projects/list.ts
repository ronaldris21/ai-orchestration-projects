/** The Projects list's URL state (`?sort=`, `?dir=`, `?client=`) and its order. Pure. */

export const SORT_KEYS = ["name", "client", "tracked"] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type SortDir = "asc" | "desc";
export type ProjectSort = { key: SortKey; dir: SortDir };

/** The first click on a column: names read A to Z, time reads most first. */
export const FIRST_DIR: Record<SortKey, SortDir> = { name: "asc", client: "asc", tracked: "desc" };
export const DEFAULT_SORT: ProjectSort = { key: "name", dir: "asc" };
/** `?client=` for projects under no client. */
export const NO_CLIENT = "none";

type RawValue = string | string[] | undefined;
const first = (value: RawValue) => (Array.isArray(value) ? value[0] : value);

export function parseProjectSort(sort: RawValue, dir: RawValue): ProjectSort {
  const key = SORT_KEYS.find((k) => k === first(sort)) ?? DEFAULT_SORT.key;
  const asked = first(dir);
  return { key, dir: asked === "asc" || asked === "desc" ? asked : FIRST_DIR[key] };
}

type Sortable = { name: string; clientName: string | null; trackedSeconds: number };

const text = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });

/** A sorted copy. Ties go by name A to Z; projects under no client come after every client, in either direction. */
export function sortProjects<T extends Sortable>(projects: readonly T[], { key, dir }: ProjectSort): T[] {
  const sign = dir === "asc" ? 1 : -1;
  const by = (a: T, b: T): number => {
    if (key === "name") return sign * text(a.name, b.name);
    if (key === "tracked") return sign * (a.trackedSeconds - b.trackedSeconds);
    if (a.clientName === null || b.clientName === null) return Number(a.clientName === null) - Number(b.clientName === null);
    return sign * text(a.clientName, b.clientName);
  };
  return [...projects].sort((a, b) => by(a, b) || text(a.name, b.name));
}
