// The product's side of `pnpm pipeline`: its deploy commands and what `status` says about its environments. It is the one
// file through which the checks reach deploy/ and cd/, so a product that deploys another way, or not yet, replaces this
// file and keeps the rest (tests/unit/checks-travel.test.ts).
import { spawnSync } from "node:child_process";
import { cdInstall, cdUninstall } from "./cd/launchd";
import { cdCommand, cdStatusLines, deployDevCommand } from "./cd/run";
import type { CommandHandlers } from "./command-args";
import { APP, classifyPortOwner, portOwnerFacts } from "./deploy/docker";
import { familyMismatch } from "./deploy/families";
import { deploy, deployedVersions, preflightCommand, rollback } from "./deploy/pipeline";
import type { AppEnv } from "./env";
import { appHealth } from "./health-status";
import { nightlyCommand, nightlyInstall, nightlyUninstall } from "./nightly";

export { isGuardedCommand, runGuarded } from "./command-args";

export type DeployCommands = {
  /** The commands that can deploy or change a launchd agent. pipeline.ts runs them through `runGuarded` only, which parses their arguments first; none of these handlers sees argv. */
  guarded: CommandHandlers;
  /** Commands that read their own arguments. */
  plain: Record<string, (args: string[]) => Promise<number>>;
  status: {
    composeFiles: readonly string[];
    /** Lines around the health block, each given as soon as it is known: the first ones still show when a later one throws. */
    beforeHealth: () => AsyncIterable<string>;
    /** Lines under an app's health line, which is `health`. */
    besideApp: (env: AppEnv, port: number, health: string) => Promise<string[]>;
    afterHealth: () => AsyncIterable<string>;
  };
};

/** CLK-181: app-prod is published on [::1] as well (browsers dial it first for hourglass.localhost). Who holds it, and does it serve the same version? */
async function secondFamily(port: number, ipv4Line: string): Promise<string> {
  const line = await appHealth(port, "[::1]");
  const owner = await portOwnerFacts(APP["app-prod"], `http://[::1]:${port}`).then(classifyPortOwner, (err: Error) => `unreadable: ${err.message}`);
  const warning = owner === "foreign" ? "FOREIGN: held by something other than app-prod, see docs/operations.md (CLK-181)" : familyMismatch([ipv4Line, line]);
  return `  ${"".padEnd(12)} ${"".padEnd(28)} app [::1]:${port} ${line} (${owner})${warning ? ` !! ${warning}` : ""}`;
}

function appImages(): string {
  const images = spawnSync("docker", ["images", "hourglass", "--format", "{{.Repository}}:{{.Tag}}  {{.CreatedSince}}"]).stdout?.toString().trim();
  return `app images\n  ${images ? images.split("\n").join("\n  ") : "(none built yet)"}`;
}

// CLK-45: which commit each environment serves against its branch tip (pnpm pipeline cd keeps them equal).
async function* beforeHealth(): AsyncGenerator<string> {
  yield appImages();
  yield "continuous deploy (origin tip as of the last fetch vs the commit /api/health reports)";
  for (const line of await cdStatusLines()) yield `  ${line}`;
}

// CLK-2: which branch and commit each deployed environment runs.
async function* afterHealth(): AsyncGenerator<string> {
  yield "deployed";
  for (const line of await deployedVersions()) yield `  ${line}`;
}

export const DEPLOY: DeployCommands = {
  guarded: {
    // CLK-45 continuous deploy: scripts/lib/cd/ (docs/deploy.md).
    cd: cdCommand,
    "cd-once": cdCommand,
    "cd:install": cdInstall,
    "cd:uninstall": cdUninstall,
    "deploy-dev": deployDevCommand,
    // CLK-2: scripts/lib/deploy/pipeline.ts (docs/operations.md). Both hold the exclusive deploy lock.
    deploy,
    rollback,
    // CLK-297: a production deploy's first checks on their own. Read-only, no lock.
    preflight: preflightCommand,
    "nightly:install": nightlyInstall,
    "nightly:uninstall": nightlyUninstall,
  },
  // CLK-246: scripts/lib/nightly.ts (docs/operations.md, "Deploy tests").
  plain: { nightly: nightlyCommand },
  status: {
    composeFiles: ["infra/docker-compose.yml", "infra/docker-compose.app-dev.yml"],
    beforeHealth,
    besideApp: async (env, port, health) => (env === "production" ? [await secondFamily(port, health)] : []),
    afterHealth,
  },
};
