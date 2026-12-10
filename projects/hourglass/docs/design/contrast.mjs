// Contrast check for docs/design/direction.md. Dependency-free: `node docs/design/contrast.mjs`.
// Edit TOKENS to match globals.css, then re-run; exit code 1 when a required pair fails.
// OKLCH -> linear sRGB (Ottosson) -> WCAG 2.x relative luminance. Alpha is composited over the second color.

const NOW = {
  light: { background: "1 0 0", foreground: "0.145 0 0", card: "1 0 0", primary: "0.52 0.11 195", "primary-foreground": "0.985 0 0", muted: "0.97 0 0", "muted-foreground": "0.556 0 0", destructive: "0.577 0.245 27.325", border: "0.922 0 0", input: "0.922 0 0", ring: "0.62 0.1 195", accent: "0.97 0 0", sidebar: "0.985 0 0", "sidebar-accent": "0.95 0.03 195", "sidebar-accent-foreground": "0.35 0.08 195" },
  dark: { background: "0.17 0.01 200", foreground: "0.97 0.005 200", card: "0.21 0.012 200", primary: "0.76 0.11 195", "primary-foreground": "0.16 0.025 200", muted: "0.27 0.014 200", "muted-foreground": "0.74 0.02 200", destructive: "0.72 0.18 22", border: "0.52 0.02 200", input: "0.5 0.02 200", ring: "0.7 0.1 195", accent: "0.3 0.04 195", sidebar: "0.19 0.012 200", "sidebar-accent": "0.3 0.04 195", "sidebar-accent-foreground": "0.96 0.02 195" },
};

const PROPOSED = {
  light: {
    background: "0.985 0.003 200", foreground: "0.21 0.015 200",
    card: "1 0 0", "card-foreground": "0.21 0.015 200",
    popover: "1 0 0", "popover-foreground": "0.21 0.015 200",
    primary: "0.50 0.105 195", "primary-foreground": "0.99 0.003 195",
    secondary: "0.955 0.006 200", "secondary-foreground": "0.27 0.02 200",
    muted: "0.955 0.006 200", "muted-foreground": "0.49 0.02 200",
    accent: "0.945 0.03 195", "accent-foreground": "0.33 0.075 195",
    destructive: "0.53 0.21 27", "destructive-foreground": "0.99 0 0",
    success: "0.46 0.12 150", warning: "0.50 0.12 70", info: "0.48 0.14 255",
    border: "0.915 0.006 200", input: "0.62 0.015 200", ring: "0.56 0.115 195",
    sidebar: "0.965 0.005 200", "sidebar-foreground": "0.27 0.02 200",
    "sidebar-accent": "0.93 0.035 195", "sidebar-accent-foreground": "0.30 0.075 195",
    "sidebar-primary": "0.50 0.105 195", "sidebar-border": "0.905 0.006 200",
    "primary-hover": "0.45 0.10 195",
  },
  dark: {
    background: "0.16 0.008 200", foreground: "0.96 0.004 200",
    card: "0.20 0.010 200", "card-foreground": "0.96 0.004 200",
    popover: "0.235 0.012 200", "popover-foreground": "0.96 0.004 200",
    primary: "0.76 0.11 195", "primary-foreground": "0.16 0.025 200",
    secondary: "0.27 0.012 200", "secondary-foreground": "0.96 0.004 200",
    muted: "0.25 0.012 200", "muted-foreground": "0.74 0.018 200",
    accent: "0.30 0.04 195", "accent-foreground": "0.96 0.02 195",
    destructive: "0.72 0.17 22", "destructive-foreground": "0.16 0.02 22",
    success: "0.76 0.14 150", warning: "0.80 0.13 80", info: "0.76 0.11 255",
    border: "0.30 0.010 200", input: "0.56 0.018 200", ring: "0.74 0.10 195",
    sidebar: "0.18 0.009 200", "sidebar-foreground": "0.96 0.004 200",
    "sidebar-accent": "0.28 0.035 195", "sidebar-accent-foreground": "0.96 0.02 195",
    "sidebar-primary": "0.76 0.11 195", "sidebar-border": "0.28 0.010 200",
    "primary-hover": "0.82 0.11 195",
  },
};

const parse = (s) => s.split(" ").map(Number);
function oklchToRgb([L, C, h]) {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return lin.map((v) => Math.min(1, Math.max(0, v))); // clip to sRGB gamut, linear light
}
const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const toHex = (lin) => "#" + lin.map((v) => { const s = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055; return Math.round(s * 255).toString(16).padStart(2, "0"); }).join("");
const mix = (fg, bg, alpha) => fg.map((v, i) => v * alpha + bg[i] * (1 - alpha));

// [foreground token, background token, minimum ratio, what it is]
const PAIRS = [
  ["foreground", "background", 4.5, "body text on page"], ["foreground", "card", 4.5, "body text on card"], ["popover-foreground", "popover", 4.5, "text in menus and dialogs"],
  ["destructive-foreground", "destructive", 4.5, "label on a solid destructive button"],
  ["muted-foreground", "background", 4.5, "secondary text on page"], ["muted-foreground", "card", 4.5, "secondary text on card"], ["muted-foreground", "muted", 4.5, "secondary text on muted fill"],
  ["primary-foreground", "primary", 4.5, "label on primary button"],
  ["primary-foreground", "primary-hover", 4.5, "label on primary button, hovered (color-mix, not an alpha fade)"],
  ["secondary-foreground", "secondary", 4.5, "label on secondary button"],
  ["accent-foreground", "accent", 4.5, "text on selected or hovered row"],
  ["primary", "background", 4.5, "link / primary-colored text on page"], ["primary", "card", 4.5, "link / primary-colored text on card"],
  ["destructive", "background", 4.5, "error text on page"], ["destructive", "card", 4.5, "error text on card"],
  ["destructive", "muted", 3, "error icon on its muted circle (status pages, CLK-207)"], ["muted-foreground", "muted", 3, "not-found icon on its muted circle (status pages, CLK-207)"],
  ["success", "card", 4.5, "success text on card"], ["warning", "card", 4.5, "warning text on card"], ["info", "card", 4.5, "info text on card"],
  ["sidebar-foreground", "sidebar", 4.5, "sidebar item"], ["sidebar-accent-foreground", "sidebar-accent", 4.5, "active sidebar item"],
  ["input", "background", 3, "control border on page"], ["input", "card", 3, "control border on card"],
  ["ring", "background", 3, "focus ring on page"], ["ring", "card", 3, "focus ring on card"], ["ring", "sidebar", 3, "focus ring on sidebar"],
  ["primary", "card", 3, "primary button fill vs card"],
];

export function report(set, name) {
  const t = (k) => oklchToRgb(parse(set[k]));
  const rows = []; let fail = 0;
  for (const [fg, bg, min, what] of PAIRS) {
    if (!set[fg] || !set[bg]) continue;
    const r = ratio(t(fg), t(bg)), ok = r >= min; if (!ok) fail++;
    rows.push(`| ${what} | \`${fg}\` on \`${bg}\` | ${toHex(t(fg))} / ${toHex(t(bg))} | ${r.toFixed(2)} | ${min} | ${ok ? "pass" : "FAIL"} |`);
  }
  // Decorative separators have no ratio requirement; report them so builders know how subtle they are.
  const deco = ["border", "sidebar-border"].filter((k) => set[k]).map((k) => `${k} vs card ${ratio(t(k), t("card")).toFixed(2)}`).join(", ");
  return { text: `### ${name}\n\n| Pair | Tokens | Hex (fg / bg) | Ratio | Needs | Result |\n|---|---|---|---|---|---|\n${rows.join("\n")}\n\nDecorative only (no WCAG requirement): ${deco}.\n`, fail };
}

if (process.argv[1].endsWith("contrast.mjs")) {
  const which = process.argv[2] === "now" ? NOW : PROPOSED;
  let fails = 0;
  for (const mode of ["light", "dark"]) { const { text, fail } = report(which[mode], `${process.argv[2] === "now" ? "Current" : "Proposed"} ${mode}`); console.log(text); fails += fail; }
  // Focus ring drawn at 50% alpha (today's `ring-ring/50`) over the page background.
  if (process.argv[2] === "now") for (const mode of ["light", "dark"]) { const s = NOW[mode]; const c = mix(oklchToRgb(parse(s.ring)), oklchToRgb(parse(s.background)), 0.5); console.log(`${mode}: ring/50 on background = ${ratio(c, oklchToRgb(parse(s.background))).toFixed(2)}`); }
  console.log(`failures: ${fails}`);
  process.exit(fails ? 1 : 0);
}
