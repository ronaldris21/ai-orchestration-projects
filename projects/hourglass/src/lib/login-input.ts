// Shape checks for credentials, run before anything is hashed, stored or counted. They also bound what the login
// limiter can ever be asked to remember.
import { z } from "zod";

export const EMAIL_MAX = 254;
export const PASSWORD_MAX = 128;

const EMAIL = z.email().max(EMAIL_MAX);

/**
 * `email` must already be trimmed. It is the check better-auth runs before it hashes (same zod, so what we count is
 * exactly what gets hashed). The length check comes first so the parser never runs over a huge string.
 */
export function isValidEmail(email: string): boolean {
  return email.length <= EMAIL_MAX && EMAIL.safeParse(email).success;
}

export function parseLoginInput(rawEmail: string, password: string): { email: string; password: string } | null {
  const trimmed = rawEmail.trim();
  if (password.length === 0 || password.length > PASSWORD_MAX || !isValidEmail(trimmed)) return null;
  return { email: trimmed.toLowerCase(), password };
}
