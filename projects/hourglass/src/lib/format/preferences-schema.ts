// Validation of submitted preferences, for server actions. Kept out of the barrel so client bundles stay free of zod.
import { z } from "zod";
import { DATE_FORMATS, DURATION_FORMATS, type Preferences, TIME_FORMATS, WEEK_STARTS } from "./preferences";

export const preferencesSchema: z.ZodType<Preferences> = z.object({
  weekStart: z.enum(WEEK_STARTS),
  dateFormat: z.enum(DATE_FORMATS),
  timeFormat: z.enum(TIME_FORMATS),
  durationFormat: z.enum(DURATION_FORMATS),
});
