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
  "build",
  "test:e2e",
  "test:visual",
] as const;
