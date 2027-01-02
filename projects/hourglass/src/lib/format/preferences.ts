// No zod here: client bundles load this file, and zod's `new Function` probe violates the CSP.
// The base's three preferences; a product adds its own in src/config/preferences.ts.
import { PRODUCT_PREFERENCES, type ProductPreferences } from "@/config/preferences";
import type { WeekStart } from "@/lib/dates";

export const WEEK_STARTS = ["monday", "sunday", "saturday"] as const;
export const DATE_FORMATS = ["MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD"] as const;
export const TIME_FORMATS = ["12h", "24h"] as const;

export type Preferences = {
  weekStart: (typeof WEEK_STARTS)[number];
  dateFormat: (typeof DATE_FORMATS)[number];
  timeFormat: (typeof TIME_FORMATS)[number];
} & ProductPreferences;

type Lists = { readonly [K in keyof Preferences]: { readonly values: readonly Preferences[K][]; readonly fallback: Preferences[K] } };

/** Every preference with what it may hold and what it is when nothing else is known. */
export const PREFERENCE_LISTS: Lists = {
  weekStart: { values: WEEK_STARTS, fallback: "monday" },
  dateFormat: { values: DATE_FORMATS, fallback: "MM/DD/YYYY" },
  timeFormat: { values: TIME_FORMATS, fallback: "12h" },
  ...PRODUCT_PREFERENCES,
};

export const PREFERENCE_KEYS = Object.keys(PREFERENCE_LISTS) as (keyof Preferences)[];

const eachPreference = (pick: (key: keyof Preferences) => string) => Object.fromEntries(PREFERENCE_KEYS.map((key) => [key, pick(key)])) as Preferences;

export const DEFAULT_PREFERENCES: Preferences = eachPreference((key) => PREFERENCE_LISTS[key].fallback);

/** Reads stored values, taking the default for any field this build doesn't know (e.g. after a rollback). Never throws. */
export function parsePreferences(raw: Partial<Record<keyof Preferences, unknown>>): Preferences {
  return eachPreference((key) => {
    const { values, fallback }: { values: readonly string[]; fallback: string } = PREFERENCE_LISTS[key];
    return values.find((value) => value === raw[key]) ?? fallback;
  });
}

const WEEKDAY_NUMBERS: Record<Preferences["weekStart"], WeekStart> = { monday: 1, sunday: 0, saturday: 6 };

export function weekStartsOn(weekStart: Preferences["weekStart"]): WeekStart {
  return WEEKDAY_NUMBERS[weekStart];
}

export type DisplayPrefs = Preferences & { timeZone: string };

export function displayPrefs(user: { timezone: string; prefs: Preferences }): DisplayPrefs {
  return { timeZone: user.timezone, ...user.prefs };
}
