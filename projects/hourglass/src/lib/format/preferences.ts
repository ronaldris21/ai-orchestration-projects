// How a user wants dates, times and durations shown (CLK-19). Pure: no DB, no React.
import { z } from "zod";
import type { DurationFormat, WeekStart } from "@/lib/time";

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

const fields = {
  weekStart: z.enum(WEEK_STARTS),
  dateFormat: z.enum(DATE_FORMATS),
  timeFormat: z.enum(TIME_FORMATS),
  durationFormat: z.enum(DURATION_FORMATS),
};

export const preferencesSchema: z.ZodType<Preferences> = z.object(fields);

const storedSchema = z.object({
  weekStart: fields.weekStart.catch(DEFAULT_PREFERENCES.weekStart),
  dateFormat: fields.dateFormat.catch(DEFAULT_PREFERENCES.dateFormat),
  timeFormat: fields.timeFormat.catch(DEFAULT_PREFERENCES.timeFormat),
  durationFormat: fields.durationFormat.catch(DEFAULT_PREFERENCES.durationFormat),
});

/** Reads stored values, taking the default for any field this build doesn't know (e.g. after a rollback). Never throws. */
export function parsePreferences(raw: Partial<Record<keyof Preferences, unknown>>): Preferences {
  return storedSchema.parse(raw);
}

const WEEKDAY_NUMBERS: Record<Preferences["weekStart"], WeekStart> = { monday: 1, sunday: 0, saturday: 6 };

export function weekStartsOn(weekStart: Preferences["weekStart"]): WeekStart {
  return WEEKDAY_NUMBERS[weekStart];
}

/** Everything a formatter needs: the preferences and the user's time zone. */
export type DisplayPrefs = Preferences & { timeZone: string };

export function displayPrefs(user: { timezone: string; prefs: Preferences }): DisplayPrefs {
  return { timeZone: user.timezone, ...user.prefs };
}
