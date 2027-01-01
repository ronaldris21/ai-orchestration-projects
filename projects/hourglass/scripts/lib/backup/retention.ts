// Which hourly copies to delete (CLK-72): 24 hourly and 7 daily. Pure. Ages are measured from the newest checked copy,
// never from the clock, so a Mac that was off for a week loses nothing until a newer copy exists.
export const HOURLY_NAME = /^hourly-(\d{8}T\d{6}Z)-([0-9a-f]{12})\.dump$/;
/** `checked`: its dump passed the cheap check. `restored`: it was restored in full and counted. */
export type HourlyBackup = { name: string; at: Date; checked: boolean; restored: boolean };
export const HOURLY_KEEP = { hourly: 24, daily: 7 } as const;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A copy with no check file may still be with another run until it is this much older than the newest checked one. */
const UNCHECKED_GRACE_MS = HOUR;

export const newestOf = <T extends HourlyBackup>(all: readonly T[], ok: (b: T) => boolean = () => true): T | undefined =>
  all.filter(ok).reduce<T | undefined>((best, b) => (!best || b.at > best.at ? b : best), undefined);

/** Names to delete. Never the newest checked, never the newest restored, and nothing at all when none is checked. */
export function hourlyToPrune(all: readonly HourlyBackup[], keep: typeof HOURLY_KEEP = HOURLY_KEEP): string[] {
  const copies = all.filter((b) => HOURLY_NAME.test(b.name));
  const newest = newestOf(copies, (b) => b.checked);
  if (!newest) return [];
  const ref = newest.at.getTime();
  const kept = new Set([newest.name, newestOf(copies, (b) => b.restored)?.name]);
  const hours = new Set<number>();
  const days = new Set<number>();
  for (const b of copies.filter((c) => c.checked).sort((a, b) => b.at.getTime() - a.at.getTime())) {
    const at = b.at.getTime();
    const hour = Math.floor(at / HOUR);
    const day = Math.floor(at / DAY);
    if (ref - at < keep.hourly * HOUR && !hours.has(hour)) {
      hours.add(hour);
      kept.add(b.name);
    }
    if (Math.floor(ref / DAY) - day < keep.daily && !days.has(day)) {
      days.add(day);
      kept.add(b.name);
    }
  }
  return copies.filter((b) => !kept.has(b.name) && (b.checked || ref - b.at.getTime() >= UNCHECKED_GRACE_MS)).map((b) => b.name);
}
