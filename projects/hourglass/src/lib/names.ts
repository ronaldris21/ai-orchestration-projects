import { z } from "zod";
import { line } from "./input";
import { stripBidiControls } from "./text";

export const NAME_MAX_LENGTH = 100;

export type NameCheck = { ok: true; name: string } | { ok: false; message: string };

/** Bounds what is normalized: room for the spaces that get collapsed. */
const rawName = z.string().max(10 * NAME_MAX_LENGTH);
/** A stored name, and the only kind of search text that can match one. */
export const nameText = line(NAME_MAX_LENGTH);

/** Strips bidi controls, trims, collapses inner whitespace and checks the length of a client, project or tag name. */
export function normalizeName(raw: unknown, label = "Name"): NameCheck {
  const tooLong = { ok: false, message: `${label} must be ${NAME_MAX_LENGTH} characters or fewer` } as const;
  const sent = rawName.safeParse(raw);
  if (!sent.success) return typeof raw === "string" ? tooLong : { ok: false, message: `${label} is required` };
  const name = stripBidiControls(sent.data.normalize("NFC")).trim().replace(/\s+/g, " ");
  if (name.length === 0) return { ok: false, message: `${label} is required` };
  if (name.length > NAME_MAX_LENGTH) return tooLong;
  return nameText.safeParse(name).success ? { ok: true, name } : { ok: false, message: `${label} can't contain control characters` };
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
