// Shape checks for credentials, run before anything is hashed, stored or counted. They also bound what the login
// limiter can ever be asked to remember.

export const EMAIL_MAX = 254;
export const PASSWORD_MAX = 128;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `email` must already be trimmed. The length check comes first so the pattern never runs over a huge string. */
export function isValidEmail(email: string): boolean {
  return email.length <= EMAIL_MAX && EMAIL.test(email);
}

export function parseLoginInput(rawEmail: string, password: string): { email: string; password: string } | null {
  const trimmed = rawEmail.trim();
  if (password.length === 0 || password.length > PASSWORD_MAX || !isValidEmail(trimmed)) return null;
  return { email: trimmed.toLowerCase(), password };
}
