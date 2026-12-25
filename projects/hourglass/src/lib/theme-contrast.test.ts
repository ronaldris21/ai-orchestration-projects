import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

type Rgb = [number, number, number];

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

function tokens(selector: string): Record<string, string> {
  const block = new RegExp(`${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

function oklchToLinear(l: number, c: number, hDeg: number): Rgb {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (x: number) => Math.min(1, Math.max(0, x));
  return [
    clip(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_),
    clip(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_),
    clip(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_),
  ];
}

function parse(value: string, under?: Rgb): Rgb {
  const m = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)%)?\s*\)$/.exec(value);
  if (!m) throw new Error(`cannot parse ${value}`);
  const rgb = oklchToLinear(Number(m[1]), Number(m[2]), Number(m[3]));
  const alpha = m[4] === undefined ? 1 : Number(m[4]) / 100;
  if (alpha === 1) return rgb;
  if (!under) throw new Error(`${value} is translucent and needs a backdrop`);
  return rgb.map((v, i) => v * alpha + under[i] * (1 - alpha)) as Rgb;
}

function overBackdrop(theme: Record<string, string>, fg: string, backdrop: string, alpha: number): Rgb {
  const under = parse(theme[backdrop]);
  return parse(theme[fg]).map((v, i) => v * alpha + under[i] * (1 - alpha)) as Rgb;
}

const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function ratio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function contrast(theme: Record<string, string>, fg: string, bg: string): number {
  const back = parse(theme[bg]);
  return ratio(parse(theme[fg], back), back);
}

const dark = tokens(".dark");
const light = tokens(":root");

const TEXT = 4.5;
const UI = 3;

describe("the contrast math", () => {
  it("gives 21:1 for black on white and 1:1 for equal colors", () => {
    expect(ratio(parse("oklch(1 0 0)"), parse("oklch(0 0 0)"))).toBeCloseTo(21, 1);
    expect(ratio(parse("oklch(0.5 0.1 195)"), parse("oklch(0.5 0.1 195)"))).toBe(1);
  });

  it("composites translucent colors over their backdrop", () => {
    const back = parse("oklch(0 0 0)");
    expect(parse("oklch(1 0 0 / 50%)", back)[0]).toBeCloseTo(0.5, 5);
  });
});

const themes = { light, dark };
const NAMES = Object.keys(light).filter((k) => k !== "radius");

describe("both themes define the same tokens", () => {
  it("has the same token names in :root and .dark (minus radius)", () => {
    expect(Object.keys(dark).filter((k) => k !== "radius").sort()).toEqual([...NAMES].sort());
  });

  it("defines the status tokens the redesign added", () => {
    for (const name of ["success", "warning", "info", "destructive-foreground", "primary-hover"]) {
      expect(light[name], name).toBeDefined();
      expect(dark[name], name).toBeDefined();
    }
  });

  it("keeps the brand hue on primary and ring", () => {
    for (const theme of [light, dark]) {
      for (const name of ["primary", "ring", "sidebar-primary"]) {
        expect(theme[name], name).toMatch(/oklch\([\d.]+ [\d.]+ 195\)/);
      }
    }
  });
});

const textPairs: [string, string][] = [
  ["foreground", "background"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "muted"],
  ["muted-foreground", "sidebar"],
  ["secondary-foreground", "secondary"],
  ["accent-foreground", "accent"],
  ["primary-foreground", "primary"],
  ["primary", "background"],
  ["primary", "card"],
  ["destructive", "background"],
  ["destructive", "card"],
  ["destructive", "muted"],
  ["destructive-foreground", "destructive"],
  ["success", "card"],
  ["warning", "card"],
  ["info", "card"],
  ["sidebar-foreground", "sidebar"],
  ["sidebar-primary-foreground", "sidebar-primary"],
  ["sidebar-accent-foreground", "sidebar-accent"],
  ["sidebar-primary", "sidebar"],
];

// `border` and `sidebar-border` are decorative dividers (CLK-62: about 1.3:1), so they have no pair here.
// `input` is the control boundary and must reach 3:1 on every surface a control sits on.
const uiPairs: [string, string][] = [
  ["input", "background"],
  ["input", "card"],
  ["input", "popover"],
  ["ring", "background"],
  ["ring", "card"],
  ["ring", "popover"],
  ["sidebar-ring", "sidebar"],
  ["primary", "card"],
  ["chart-1", "card"],
  ["chart-2", "card"],
  ["chart-3", "card"],
  ["chart-4", "card"],
  ["chart-5", "card"],
];

describe.each(Object.entries(themes))("%s theme meets WCAG AA", (_name, theme) => {
  it.each(textPairs)("text %s on %s is at least 4.5:1", (fg, bg) => {
    expect(contrast(theme, fg, bg)).toBeGreaterThanOrEqual(TEXT);
  });

  it.each(uiPairs)("%s against %s is at least 3:1", (fg, bg) => {
    expect(contrast(theme, fg, bg)).toBeGreaterThanOrEqual(UI);
  });

  it("keeps decorative borders lighter than control borders", () => {
    expect(contrast(theme, "border", "card")).toBeLessThan(contrast(theme, "input", "card"));
  });
});

describe.each(Object.entries(themes))("%s theme: text on the translucent fills components use", (_name, theme) => {
  const fills: [string, string, string, number][] = [
    ["foreground", "accent", "card", 0.5],
    ["foreground", "accent", "background", 0.5],
    ["muted-foreground", "muted", "card", 0.5],
    ["foreground", "muted", "card", 0.5],
    ["muted-foreground", "accent", "card", 0.5],
    ["sidebar-foreground", "sidebar-accent", "sidebar", 0.6],
  ];
  it.each(fills)("%s on %s at %s alpha over %s is at least 4.5:1", (fg, fill, over, alpha) => {
    const bg = overBackdrop(theme, fill, over, alpha);
    expect(ratio(parse(theme[fg], bg), bg)).toBeGreaterThanOrEqual(TEXT);
  });
});

// A data: URI can't read a color token, so the dropdown's arrow carries its own copy of the text color.
describe.each(Object.entries(themes))("%s theme: the dropdown arrow", (_name, theme) => {
  it("is drawn in the text color", () => {
    expect(theme["select-chevron"]).toContain(`stroke='${theme.foreground}'`);
  });
});
