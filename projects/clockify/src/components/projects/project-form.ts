// Client-side validation for the project dialog. The server re-validates everything (src/server/projects.ts); this
// only gives instant feedback and keeps the form's shape in one place.
import { normalizeName } from "@/lib/names";
import { PROJECT_COLORS, toPaletteColor, type ProjectColor } from "@/lib/project-colors";

export const COLOR_NAMES: Record<ProjectColor, string> = {
  "#2563eb": "Blue",
  "#0891b2": "Cyan",
  "#0d9488": "Teal",
  "#16a34a": "Green",
  "#65a30d": "Lime",
  "#ca8a04": "Amber",
  "#ea580c": "Orange",
  "#dc2626": "Red",
  "#db2777": "Pink",
  "#9333ea": "Purple",
  "#4f46e5": "Indigo",
  "#475569": "Slate",
};

export type ProjectFormValues = { name: string; clientId: string; color: string; billableByDefault: boolean };
export type ProjectPayload = { name: string; clientId: string | null; color: ProjectColor; billableByDefault: boolean };
export type FormCheck = { ok: true; value: ProjectPayload } | { ok: false; field: "name" | "client" | "color"; message: string };

export function emptyProjectForm(): ProjectFormValues {
  return { name: "", clientId: "", color: PROJECT_COLORS[0], billableByDefault: true };
}

/** `clientIds` are the clients offered in the select; "" means "No client". */
export function validateProjectForm(values: ProjectFormValues, clientIds: readonly string[]): FormCheck {
  const name = normalizeName(values.name, "Project name");
  if (!name.ok) return { ok: false, field: "name", message: name.message };
  if (values.clientId !== "" && !clientIds.includes(values.clientId)) {
    return { ok: false, field: "client", message: "Pick a client from the list" };
  }
  const color = toPaletteColor(values.color);
  if (!color) return { ok: false, field: "color", message: "Pick a color from the palette" };
  return { ok: true, value: { name: name.name, clientId: values.clientId || null, color, billableByDefault: values.billableByDefault } };
}
