import { DEPLOY_STAGE } from "./deploy-test-paths";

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
