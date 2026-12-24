// The entries whose `$` the user has toggled (CLK-159), kept in localStorage so a reload doesn't forget it. A project's
// billable default never reaches a listed entry. Per browser: the server keeps no such mark.
const KEY = "hourglass:billable-toggled";
/** Oldest marks fall out first. */
const MAX_KEPT = 500;

/** What this page marked, for a browser that refuses storage. */
const inPage = new Set<string>();

function stored(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
}

export const wasBillableToggled = (id: string): boolean => inPage.has(id) || stored().includes(id);

export function markBillableToggled(id: string): void {
  inPage.add(id);
  try {
    localStorage.setItem(KEY, JSON.stringify([...stored().filter((kept) => kept !== id), id].slice(-MAX_KEPT)));
  } catch {}
}

/** A copy of an entry (Duplicate, Continue) keeps the user's `$` as theirs. */
export function copyBillableToggle(from: string, to: string): void {
  if (wasBillableToggled(from)) markBillableToggled(to);
}
