/** The 12 colors a project can take. Stored as lowercase #rrggbb. */
export const PROJECT_COLORS = [
  "#2563eb", // blue
  "#0891b2", // cyan
  "#0d9488", // teal
  "#16a34a", // green
  "#65a30d", // lime
  "#ca8a04", // amber
  "#ea580c", // orange
  "#dc2626", // red
  "#db2777", // pink
  "#9333ea", // purple
  "#4f46e5", // indigo
  "#475569", // slate
] as const;

export type ProjectColor = (typeof PROJECT_COLORS)[number];

export const DEFAULT_PROJECT_COLOR: ProjectColor = PROJECT_COLORS[0];

/** Accepts any case (#2563EB) and returns the palette's stored form, or null when the color is not in the palette. */
export function toPaletteColor(raw: unknown): ProjectColor | null {
  if (typeof raw !== "string") return null;
  const lower = raw.trim().toLowerCase();
  return (PROJECT_COLORS as readonly string[]).includes(lower) ? (lower as ProjectColor) : null;
}
