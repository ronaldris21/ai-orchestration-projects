import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

const digest = (file: string) => (existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : null);

/**
 * Why this checkout's production settings (`here`) may not be deployed, or null. A worktree slot copies the file when it is
 * made, so after a rotation an old slot would bring the old secret back. Names files, never a value or a hash.
 */
export function settingsRefusal(here: string, shared: string): string | null {
  const want = digest(shared);
  if (here === shared || (want !== null && digest(here) === want)) return null;
  if (want === null) return "the main checkout has no .env.production; the owner restores it";
  return `this checkout's .env.production is not the main checkout's, so it may carry an old secret. Fix: cp '${shared}' '${here}'`;
}
