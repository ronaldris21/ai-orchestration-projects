// @vitest-environment jsdom
// Each server render passes the provider a new object with the same preferences. The formatter must stay the same one,
// or everything that depends on it runs again, and change when any preference does, a product's too.
import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { Formatter } from "./formatter";
import { DEFAULT_PREFERENCES, type DisplayPrefs } from "./preferences";
import { FormatProvider, useFormat } from "./provider";

afterEach(cleanup);

describe("FormatProvider", () => {
  it("keeps its formatter while the preferences read the same, and makes a new one when one changes", () => {
    const seen: Formatter[] = [];
    function Reader() {
      seen.push(useFormat());
      return null;
    }
    const withPrefs = (change: Partial<DisplayPrefs> = {}) =>
      createElement(FormatProvider, { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC", ...change } }, createElement(Reader));

    const { rerender } = render(withPrefs());
    rerender(withPrefs());
    rerender(withPrefs({ durationFormat: "decimal" }));

    expect(seen[1]).toBe(seen[0]);
    expect(seen[2]).not.toBe(seen[1]);
    expect(seen.map((fmt) => fmt.duration(5400))).toEqual(["1:30:00", "1:30:00", "1.50"]);
  });
});
