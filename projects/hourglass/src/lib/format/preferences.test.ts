import { describe, expect, it } from "vitest";
import { DURATION_FORMATS } from "@/config/preferences";
import { prefDurationFormat } from "@/db/product-columns";
import { prefDateFormat, prefTimeFormat, prefWeekStart } from "@/db/schema/auth";
import { DATE_FORMATS, DEFAULT_PREFERENCES, displayPrefs, parsePreferences, TIME_FORMATS, WEEK_STARTS, weekStartsOn } from "./preferences";
import { preferencesSchema } from "./preferences-schema";

const chosen = { weekStart: "saturday", dateFormat: "DD/MM/YYYY", timeFormat: "24h", durationFormat: "decimal" } as const;

describe("preference values", () => {
  it("are the same list in the database enums and in the app", () => {
    expect(prefWeekStart.enumValues).toEqual([...WEEK_STARTS]);
    expect(prefDateFormat.enumValues).toEqual([...DATE_FORMATS]);
    expect(prefTimeFormat.enumValues).toEqual([...TIME_FORMATS]);
    expect(prefDurationFormat.enumValues).toEqual([...DURATION_FORMATS]);
  });

  it("default to monday, MM/DD/YYYY, 12h and full", () => {
    expect(DEFAULT_PREFERENCES).toEqual({ weekStart: "monday", dateFormat: "MM/DD/YYYY", timeFormat: "12h", durationFormat: "full" });
  });

  it("validate a chosen set and refuse an unknown value", () => {
    expect(preferencesSchema.safeParse(chosen).data).toEqual(chosen);
    expect(preferencesSchema.safeParse({ ...chosen, timeFormat: "25h" }).success).toBe(false);
    expect(preferencesSchema.safeParse({ ...chosen, weekStart: "" }).success).toBe(false);
  });
});

describe("parsePreferences", () => {
  it("keeps good values", () => {
    expect(parsePreferences(chosen)).toEqual(chosen);
  });

  it("falls back field by field on an unknown or missing value, without throwing", () => {
    expect(parsePreferences({ ...chosen, dateFormat: "DD.MM.YYYY", durationFormat: null })).toEqual({ ...chosen, dateFormat: "MM/DD/YYYY", durationFormat: "full" });
    expect(parsePreferences({})).toEqual(DEFAULT_PREFERENCES);
  });
});

it("maps the week start to a weekday number", () => {
  expect(WEEK_STARTS.map(weekStartsOn)).toEqual([1, 0, 6]);
});

it("builds what a formatter needs from a user", () => {
  expect(displayPrefs({ timezone: "Europe/Berlin", prefs: chosen })).toEqual({ timeZone: "Europe/Berlin", ...chosen });
});
