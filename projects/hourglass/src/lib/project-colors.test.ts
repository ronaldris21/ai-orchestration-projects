import { describe, expect, it } from "vitest";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, PROJECT_COLORS, toPaletteColor } from "./project-colors";

function luminance(hex: string): number {
  const channel = (i: number) => {
    const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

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

  it("gives every color an ink that reads at 4.5:1 or better on it, and picks the stronger of the two", () => {
    expect(Object.keys(PROJECT_COLOR_INK).sort()).toEqual([...PROJECT_COLORS].sort());
    for (const color of PROJECT_COLORS) {
      const ink = PROJECT_COLOR_INK[color];
      const other = ink === "#ffffff" ? "#0b0f10" : "#ffffff";
      expect(contrast(ink, color), color).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ink, color), color).toBeGreaterThanOrEqual(contrast(other, color));
    }
  });
});
