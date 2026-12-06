import { describe, expect, it } from "vitest";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLORS, toPaletteColor } from "./project-colors";

describe("project color palette", () => {
  it("has 12 distinct lowercase #rrggbb colors", () => {
    expect(PROJECT_COLORS).toHaveLength(12);
    expect(new Set(PROJECT_COLORS).size).toBe(12);
    for (const c of PROJECT_COLORS) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    expect(PROJECT_COLORS).toContain(DEFAULT_PROJECT_COLOR);
  });

  it("accepts palette colors in any case and returns the stored form", () => {
    expect(toPaletteColor("#2563EB")).toBe("#2563eb");
    expect(toPaletteColor(" #16a34a ")).toBe("#16a34a");
  });

  it("rejects colors outside the palette and malformed input", () => {
    expect(toPaletteColor("#123456")).toBeNull();
    expect(toPaletteColor("red")).toBeNull();
    expect(toPaletteColor("#2563eb80")).toBeNull();
    expect(toPaletteColor(42)).toBeNull();
  });
});
