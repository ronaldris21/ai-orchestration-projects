import { rmSync } from "node:fs";
import { join } from "node:path";
import { DEPLOY_STAGE } from "./deploy-test-paths";

/** What `next build` and `next dev` generate for the type check: the paths tsconfig.json includes by name. */
const GENERATED_TYPES = ["next-env.d.ts", ".next/types", ".next/dev/types"];

/**
 * Cleared before the stages. A reused slot's stale route types can fail `typecheck`, and its next-env.d.ts hides that a
 * fresh checkout can't type-check (CLK-429). Only types: .next/standalone may be serving a preview from this worktree.
 */
export function clearGeneratedTypes(root: string): void {
  for (const path of GENERATED_TYPES) rmSync(join(root, path), { recursive: true, force: true });
}

/**
 * The stages of `pnpm pipeline ci`, in order. Each name is a package.json script. `test:visual` runs last, on the build
 * that `build` made and `test:e2e` already exercised, so a UI change can't reach a green CI record without its baseline
 * images being reviewed (CLK-81).
 */
export const CI_STAGES = [
  "migrations",
  "audit",
  "typecheck",
  "lint",
  "quality",
  "test:unit",
  "test:integration",
  DEPLOY_STAGE,
  "build",
  "test:e2e",
  "test:visual",
] as const;

/** CLK-246: the stages a run must pass: all of them, without the deploy chain when no deploy path changed. */
export const stagesFor = (deployTests: "ran" | "skipped") => (deployTests === "ran" ? CI_STAGES : CI_STAGES.filter((s) => s !== DEPLOY_STAGE));
