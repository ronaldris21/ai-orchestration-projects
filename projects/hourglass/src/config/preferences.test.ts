import { describe, expect, it } from "vitest";
import { parsePreferences } from "@/lib/format";
import { PRODUCT_PREFERENCE_FIELDS, PRODUCT_PREFERENCES, productFormatter } from "./preferences";

describe("the product's preferences", () => {
  it("each have one select on the profile page, offering exactly their values in order", () => {
    expect(PRODUCT_PREFERENCE_FIELDS.map((field) => field.key)).toEqual(Object.keys(PRODUCT_PREFERENCES));
    for (const { key, options } of PRODUCT_PREFERENCE_FIELDS) {
      expect(options.map(([value]) => value)).toEqual(PRODUCT_PREFERENCES[key].values);
    }
  });

  it("read a stored value the build doesn't know as the fallback", () => {
    expect(parsePreferences({ durationFormat: "weeks" }).durationFormat).toBe("full");
    expect(parsePreferences({ durationFormat: "decimal" }).durationFormat).toBe("decimal");
  });

  it("add the two duration formats to the formatter", () => {
    const fmt = productFormatter({ durationFormat: "decimal" });
    expect([fmt.duration(5400), fmt.durationExact(5400)]).toEqual(["1.50", "1:30:00"]);
  });
});
