/**
 * Minimal time zone math for the generator (Intl only; never the host's own zone).
 * Civil dates are "YYYY-MM-DD" strings. Duplicated on purpose from the CLK-6 time library so this
 * module needs nothing but Node; swap to `@/lib/time` once both are on main if you prefer.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

function parts(timeZone: string, ms: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(ms))) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return out;
}

/** Throws RangeError for an unknown zone. */
export function assertTimeZone(timeZone: string): void {
  formatter(timeZone);
}

/** Wall clock minus UTC, in ms, at the given instant. */
export function offsetMs(timeZone: string, instantMs: number): number {
  const p = parts(timeZone, instantMs);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(instantMs / 1000) * 1000;
}

/** The civil date of an instant in a zone. */
export function localDate(instantMs: number, timeZone: string): string {
  const p = parts(timeZone, instantMs);
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

const DAY_MS = 86_400_000;
const utcMsOf = (date: string): number => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

export function addDays(date: string, days: number): string {
  return new Date(utcMsOf(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(date: string): number {
  return new Date(utcMsOf(date)).getUTCDay();
}

/** Whole days from `a` to `b` (positive when b is later). */
export function daysBetween(a: string, b: string): number {
  return Math.round((utcMsOf(b) - utcMsOf(a)) / DAY_MS);
}

/**
 * The instant at which the wall clock in `timeZone` reads `date` + `minutesOfDay` (may exceed 1440 to roll into the
 * next day). A time inside a DST gap lands just after the gap; an ambiguous time takes one of its two instants.
 */
export function zonedInstant(date: string, minutesOfDay: number, timeZone: string): number {
  const wall = utcMsOf(date) + minutesOfDay * 60_000;
  const guess = wall - offsetMs(timeZone, wall);
  return wall - offsetMs(timeZone, guess);
}
