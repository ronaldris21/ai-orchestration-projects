import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { parseThemeChoice, resolveTheme, THEME_STORAGE_KEY, themeInitScript, type ResolvedTheme } from "./theme";

describe("resolveTheme", () => {
  it.each([
    ["light", false, "light"],
    ["light", true, "light"],
    ["dark", false, "dark"],
    ["dark", true, "dark"],
    ["system", false, "light"],
    ["system", true, "dark"],
  ] as const)("%s with system dark=%s → %s", (choice, systemDark, expected) => {
    expect(resolveTheme(choice, systemDark)).toBe(expected);
  });

  it.each([["banana"], [""], [null], [undefined], [42], ["DARK"], [{}]])("treats the unknown stored value %j as System", (stored) => {
    expect(parseThemeChoice(stored)).toBe("system");
    expect(resolveTheme(stored, true)).toBe("dark");
    expect(resolveTheme(stored, false)).toBe("light");
  });
});

type Run = { dark: boolean; colorScheme: string };

function runInitScript(stored: string | null, systemDark: boolean, storageThrows = false): Run {
  const classes = new Set<string>();
  const root = {
    style: { colorScheme: "" },
    classList: {
      toggle: (name: string, force: boolean) => (force ? classes.add(name) : classes.delete(name)),
    },
  };
  runInNewContext(themeInitScript, {
    localStorage: {
      getItem: (key: string) => {
        if (storageThrows) throw new Error("blocked");
        return key === THEME_STORAGE_KEY ? stored : null;
      },
    },
    matchMedia: () => ({ matches: systemDark }),
    document: { documentElement: root },
  });
  return { dark: classes.has("dark"), colorScheme: root.style.colorScheme };
}

describe("themeInitScript (the no-flash script in <head>)", () => {
  const stored = ["light", "dark", "system", null, "banana"];
  const cases = stored.flatMap((s) => [true, false].map((sys) => [s, sys] as const));
  it.each(cases)("stored %j, system dark=%s: same answer as resolveTheme", (s, sys) => {
    const expected: ResolvedTheme = resolveTheme(s, sys);
    expect(runInitScript(s, sys)).toEqual({ dark: expected === "dark", colorScheme: expected });
  });

  it("falls back to the OS setting when storage is blocked", () => {
    expect(runInitScript(null, true, true)).toEqual({ dark: true, colorScheme: "dark" });
    expect(runInitScript(null, false, true)).toEqual({ dark: false, colorScheme: "light" });
  });
});
