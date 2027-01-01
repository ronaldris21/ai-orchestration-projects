// No zod here: client bundles load this file, and zod's `new Function` probe violates the CSP.
import type { WeekStart } from "@/lib/dates";
import type { DurationFormat } from "@/lib/time";

export const WEEK_STARTS = ["monday", "sunday", "saturday"] as const;
export const DATE_FORMATS = ["MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD"] as const;
export const TIME_FORMATS = ["12h", "24h"] as const;
export const DURATION_FORMATS = ["full", "compact", "decimal"] as const satisfies readonly DurationFormat[];

export type Preferences = {
  weekStart: (typeof WEEK_STARTS)[number];
  dateFormat: (typeof DATE_FORMATS)[number];
  timeFormat: (typeof TIME_FORMATS)[number];
  durationFormat: DurationFormat;
};

export const DEFAULT_PREFERENCES: Preferences = { weekStart: "monday", dateFormat: "MM/DD/YYYY", timeFormat: "12h", durationFormat: "full" };

const known = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => values.find((v) => v === value) ?? fallback;

/** Reads stored values, taking the default for any field this build doesn't know (e.g. after a rollback). Never throws. */
export function parsePreferences(raw: Partial<Record<keyof Preferences, unknown>>): Preferences {
  return {
    weekStart: known(WEEK_STARTS, raw.weekStart, DEFAULT_PREFERENCES.weekStart),
    dateFormat: known(DATE_FORMATS, raw.dateFormat, DEFAULT_PREFERENCES.dateFormat),
    timeFormat: known(TIME_FORMATS, raw.timeFormat, DEFAULT_PREFERENCES.timeFormat),
    durationFormat: known(DURATION_FORMATS, raw.durationFormat, DEFAULT_PREFERENCES.durationFormat),
  };
}

const WEEKDAY_NUMBERS: Record<Preferences["weekStart"], WeekStart> = { monday: 1, sunday: 0, saturday: 6 };

export function weekStartsOn(weekStart: Preferences["weekStart"]): WeekStart {
  return WEEKDAY_NUMBERS[weekStart];
}

export type DisplayPrefs = Preferences & { timeZone: string };

export function displayPrefs(user: { timezone: string; prefs: Preferences }): DisplayPrefs {
  return { timeZone: user.timezone, ...user.prefs };
}
