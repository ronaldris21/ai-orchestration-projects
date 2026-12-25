export type TeamTab = "members" | "invites";

/** The tab the address asks for. Anyone who may not manage the team gets the members, whatever it says. */
export function teamTab(value: unknown, manage: boolean): TeamTab {
  return manage && value === "invites" ? "invites" : "members";
}

/** Rows whose name or email contains the query, ignoring case. An empty query keeps everyone. */
export function findPeople<T extends { name?: string; email: string }>(people: readonly T[], query: string): readonly T[] {
  const q = query.trim().toLowerCase();
  if (!q) return people;
  return people.filter((p) => [p.name ?? "", p.email].some((text) => text.toLowerCase().includes(q)));
}

/** What a question adds when this person's pending invites will stop working. */
export function invitesThatStop(count: number, sender: "you" | "they"): string {
  if (count === 0) return "";
  if (count === 1) return ` 1 pending invite ${sender} sent stops working until an owner or admin keeps it.`;
  return ` ${count} pending invites ${sender} sent stop working until an owner or admin keeps them.`;
}
