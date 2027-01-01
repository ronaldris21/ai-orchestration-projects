// What this product adds to a person's display preferences. The base stores, validates and offers whatever is listed
// here (src/lib/format/, server/auth.ts, the profile form). Client bundles load this file, so no zod: its `new Function`
// probe violates the CSP.
import { type DurationFormat, formatDuration } from "@/lib/time";

export const DURATION_FORMATS = ["full", "compact", "decimal"] as const satisfies readonly DurationFormat[];

/** Each key is a column of src/db/product-columns.ts on `user`. */
export type ProductPreferences = { durationFormat: DurationFormat };

export const PRODUCT_PREFERENCES = {
  durationFormat: { values: DURATION_FORMATS, fallback: "full" },
} as const satisfies { [K in keyof ProductPreferences]: { values: readonly ProductPreferences[K][]; fallback: ProductPreferences[K] } };

/** Their selects on the profile page, after the base ones. `name` is the form's field. */
export const PRODUCT_PREFERENCE_FIELDS = [
  {
    name: "duration_format",
    key: "durationFormat",
    label: "Duration format",
    options: [["full", "Full (1:30:00)"], ["compact", "Compact (1:30)"], ["decimal", "Decimal (1.50)"]],
  },
] as const satisfies readonly { name: string; key: keyof ProductPreferences; label: string; options: readonly (readonly [string, string])[] }[];

/** What this product adds to the `Formatter` of src/lib/format/. */
export type ProductFormatter = {
  /** In the user's duration format. */
  duration(seconds: number): string;
  /** Always `h:mm:ss`: the running timer, the tab title and the values of duration inputs, which must parse back. */
  durationExact(seconds: number): string;
};

export function productFormatter({ durationFormat }: ProductPreferences): ProductFormatter {
  return {
    duration: (seconds) => formatDuration(seconds, durationFormat),
    durationExact: (seconds) => formatDuration(seconds, "full"),
  };
}
