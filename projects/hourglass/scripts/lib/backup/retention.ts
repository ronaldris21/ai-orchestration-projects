// Which hourly copies to delete (CLK-72): 24 hourly and 7 daily. Pure: the caller gives the time.
//
// Above everything else, a clean-up never leaves fewer good copies than that. The 24 newest, and the newest of each of the 7
// newest days that hold one, are counted and not aged, so no wrong clock thins them. Ages only add to them, measured from
// the newest good copy no later than now. A copy dated later than now is left alone and counts for nothing.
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

/** The UTC day a copy is from. */
export const dayOf = (b: HourlyBackup): number => Math.floor(b.at.getTime() / DAY);

/** Names to delete. Never the newest checked, never the newest restored, and nothing at all when none is checked. */
export function hourlyToPrune(all: readonly HourlyBackup[], now: Date, keep: typeof HOURLY_KEEP = HOURLY_KEEP): string[] {
  // A date that is none compares false, so such a name is left out as well.
  const copies = all.filter((b) => HOURLY_NAME.test(b.name) && b.at.getTime() <= now.getTime());
  const good = copies.filter((b) => b.checked).sort((a, b) => b.at.getTime() - a.at.getTime());
  if (!good[0]) return [];
  const ref = good[0].at.getTime();
  const kept = new Set([newestOf(copies, (b) => b.restored)?.name, ...good.slice(0, keep.hourly).map((b) => b.name)]);
  const hours = new Set<number>();
  const days = new Set<number>();
  for (const b of good) {
    const hour = Math.floor(b.at.getTime() / HOUR);
    if (ref - b.at.getTime() < keep.hourly * HOUR && !hours.has(hour)) {
      hours.add(hour);
      kept.add(b.name);
    }
    if (days.size < keep.daily && !days.has(dayOf(b))) {
      days.add(dayOf(b));
      kept.add(b.name);
    }
  }
  return copies.filter((b) => !kept.has(b.name) && (b.checked || ref - b.at.getTime() >= UNCHECKED_GRACE_MS)).map((b) => b.name);
}
