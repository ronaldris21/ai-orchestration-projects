// CLK-343: the settings files of the rehearsal test's temporary tree. Compose wants a file for every env_file it names.
import { constants, copyFileSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

/** Committed stand-in for .env.production: the tree under test never holds, or links to, the real one. */
export const PRODUCTION_DUMMY = "tests/fixtures/production-settings.dummy";

/**
 * Gives `tree`, a temporary copy of the project, its settings: development and testing linked from `root`, so no secret
 * is copied, and production copied from the dummy. An existing file is never replaced (COPYFILE_EXCL).
 */
export function settingsForTree(root: string, tree: string): void {
  if (!realpathSync(tree).startsWith(realpathSync(tmpdir()) + sep)) throw new Error(`refusing to write settings outside the temporary folder: ${tree}`);
  for (const env of [".env.development", ".env.testing"]) symlinkSync(join(root, env), join(tree, env));
  copyFileSync(join(root, PRODUCTION_DUMMY), join(tree, ".env.production"), constants.COPYFILE_EXCL);
}
