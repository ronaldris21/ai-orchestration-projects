import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

const digest = (file: string) => (existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : null);

/**
 * Why this checkout's production settings (`here`) may not be deployed, or null. A worktree slot copies the file when it is
 * made, so after a rotation an old slot would bring the old secret back. `cdFolder` is CD's production checkout, where
 * manual commands run. Names files, never a value or a hash.
 */
export function settingsRefusal(here: string, shared: string, cdFolder: string): string | null {
  const want = digest(shared);
  if (here === shared || (want !== null && digest(here) === want)) return null;
  if (want === null) return "the main checkout has no .env.production; the owner restores it";
  return (
    `this checkout's .env.production is not the main checkout's, so it may carry an old secret. Run this from CD's production folder: '${cdFolder}'. ` +
    `If that folder does not exist, or you are already in it, the owner runs this in their own terminal: cp '${shared}' '${here}'`
  );
}
