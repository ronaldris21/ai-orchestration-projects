/** The two letters that stand for a person: the first of their first and last names. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const picked = words.length > 1 ? [words[0]!, words[words.length - 1]!] : words;
  return picked.map((word) => Array.from(word)[0]!.toLocaleUpperCase()).join("");
}

const DAY_MS = 86_400_000;

/** How long a pending invite has left, in whole days, rounded up so it never reads shorter than it is. */
export function expiresIn(expiresAt: Date, now: Date): string {
  const days = Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS);
  if (days <= 0) return "Expired";
  return days === 1 ? "Expires in 1 day" : `Expires in ${days} days`;
}

/** True when the person's name or email holds the typed text, whatever the case. */
export function matchesPerson(person: { name: string; email: string }, query: string): boolean {
  return `${person.name}\n${person.email}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}
