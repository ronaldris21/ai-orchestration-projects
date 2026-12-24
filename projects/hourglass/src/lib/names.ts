import { stripBidiControls } from "./text";

export const NAME_MAX_LENGTH = 100;

export type NameCheck = { ok: true; name: string } | { ok: false; message: string };

/** NFC, without bidi controls, trimmed, and every run of whitespace (a pasted tab too) as one space. */
export const collapseName = (raw: string): string => stripBidiControls(raw.normalize("NFC")).trim().replace(/\s+/g, " ");

/** Collapses and length-checks a client, project or tag name. */
export function normalizeName(raw: unknown, label = "Name"): NameCheck {
  if (typeof raw !== "string") return { ok: false, message: `${label} is required` };
  const name = collapseName(raw);
  if (name.length === 0) return { ok: false, message: `${label} is required` };
  if (name.length > NAME_MAX_LENGTH) return { ok: false, message: `${label} must be ${NAME_MAX_LENGTH} characters or fewer` };
  return { ok: true, name };
}

/** The comparison key behind the case-insensitive uniqueness rule. Mirrors the `lower(name)` unique indexes. */
export function nameKey(name: string): string {
  return name.toLowerCase();
}

/** True when `name` collides with any of `existing` under the uniqueness rule. */
export function isDuplicateName(name: string, existing: readonly string[]): boolean {
  const key = nameKey(name);
  return existing.some((other) => nameKey(other) === key);
}

/** Escapes LIKE wildcards so a search box matches its text literally. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}
