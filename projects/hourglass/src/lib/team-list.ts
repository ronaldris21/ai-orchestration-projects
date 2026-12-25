/** From this many people on, the Team page offers a search field. */
export const SEARCH_FROM = 10;

/** People whose name or email contains the query, ignoring case. An empty query keeps everyone. */
export function findPeople<T extends { name: string; email: string }>(people: readonly T[], query: string): readonly T[] {
  const q = query.trim().toLowerCase();
  if (!q) return people;
  return people.filter((p) => p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q));
}
