import { z } from "zod";
import { PREFERENCE_KEYS, PREFERENCE_LISTS, type Preferences } from "./preferences";

/** Only the listed preferences come out: any other field of the input is dropped. */
export const preferencesSchema = z.object(
  Object.fromEntries(PREFERENCE_KEYS.map((key) => [key, z.enum(PREFERENCE_LISTS[key].values)])),
) as unknown as z.ZodType<Preferences>;
