// pnpm pipeline <ci | preview | status | preflight | deploy | rollback | cd | nightly> — the project's only CI/CD entry point. No external CI yet
// (docs/deploy.md maps each local piece to its external equivalent).
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CiArgs, parseCiArgs } from "./lib/ci-args";
import { buildRecord, ciRecordDir, writeRecord, type StageResult } from "./lib/ci-record";
import { withCiSlot } from "./lib/ci-slots";
import { clearGeneratedTypes, stagesFor } from "./lib/ci-stages";
import { isShuttingDown, killGroupOnCleanup } from "./lib/cleanup";
import { type CommandHandlers, isGuardedCommand, runGuarded } from "./lib/command-args";
import { git, sharedProjectDir } from "./lib/cd/exec";
import { cdInstall, cdUninstall } from "./lib/cd/launchd";
import { cdCommand, cdStatusLines, deployDevCommand } from "./lib/cd/run";
import { sweepOrphanDbs } from "./lib/db";
import { APP, classifyPortOwner, portOwnerFacts } from "./lib/deploy/docker";
import { familyMismatch } from "./lib/deploy/families";
import { type DeployTestsDecision, decideDeployTests, readDeployDiff } from "./lib/deploy-test-paths";
import { deploy, deployedVersions, preflightCommand, rollback } from "./lib/deploy/pipeline";
import { PROJECT_ROOT, maskSecrets } from "./lib/env";
import { type EmailCounts, emailLabel, lastEmailCounts, purgeLabel } from "./lib/health-status";
import { LockBusyError, withLock } from "./lib/lock";
import { nightlyCommand, nightlyInstall, nightlyUninstall } from "./lib/nightly";
import { previewCommand } from "./lib/preview";

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** Runs a command with output captured (masked) to a log file. Never streams raw output to the terminal. */
function runCaptured(cmd: string, args: string[], logFile: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1", CI: "1" };
    delete env.FORCE_COLOR; // pnpm sets it; it would override NO_COLOR and put ANSI codes in the logs
    // Own process group, so a SIGTERM to this run reaches the whole stage tree, spawnSync'd children included.
    const child = spawn(cmd, args, { cwd: PROJECT_ROOT, env, detached: true });
    killGroupOnCleanup(child);
    let output = "";
    child.stdout.on("data", (c: Buffer) => (output += c.toString()));
    child.stderr.on("data", (c: Buffer) => (output += c.toString()));
    child.on("close", (code) => {
      const masked = maskSecrets(output);
      writeFileSync(logFile, masked);
      resolve({ code: code ?? 1, output: masked });
    });
  });
}

/** HEAD and whether the tree is clean (untracked files count). An unreadable repo is "unknown" and dirty, never ok. */
function treeState(): { sha: string; tree: string; clean: boolean; branch: string } {
  try {
    return {
      sha: git(["rev-parse", "HEAD"]),
      tree: git(["rev-parse", "HEAD^{tree}"]),
      // Untracked files count, judged by .gitignore files only: a local .git/info/exclude can hide a whole project folder.
      clean: git(["status", "--porcelain"]) === "" && git(["ls-files", "--others", "--exclude-per-directory=.gitignore"]) === "",
      branch: git(["rev-parse", "--abbrev-ref", "HEAD"]),
    };
  } catch {
    return { sha: "unknown", tree: "unknown", clean: false, branch: "unknown" };
  }
}

/** Runs the stages, then records the outcome by the SHA the run started on (CLK-55). `ci` below takes a CI slot first. */
async function ciRun(): Promise<number> {
  let args: CiArgs;
  try {
    args = parseCiArgs(process.argv.slice(3));
  } catch (err) {
    console.error((err as Error).message);
    return 2;
  }
  const startedAt = new Date();
  const start = treeState();
  const decision = decideDeployTests({
    force: args.deployTests === "always",
    release: process.env.CI_PRIORITY === "release",
    dirty: !start.clean,
    ...readDeployDiff(git),
  });
  const stages: StageResult[] = [];
  const code = await runCi(stages, decision);
  if (isShuttingDown()) return code;
  const end = treeState();
  try {
    const file = writeRecord(
      ciRecordDir(sharedProjectDir()),
      buildRecord({
        sha: start.sha, endSha: end.sha, branch: start.branch, cleanAtStart: start.clean, cleanAtEnd: end.clean,
        stages, startedAt, finishedAt: new Date(), tree: start.tree,
        deployTests: decision.run ? "ran" : "skipped", deployTestsReason: decision.reason, deployTestsBase: decision.base,
      }),
    );
    console.log(`record: ${file}`);
  } catch (err) {
    console.error(`could not write the CI record: ${(err as Error).message}`);
    return 1;
  }
  return code;
}

const ci = () => withCiSlot(ciRun);

async function runCi(results: StageResult[], deploy: DeployTestsDecision): Promise<number> {
  const started = Date.now();
  const runDir = join(PROJECT_ROOT, ".ai-setup", "runs", `ci-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(runDir, { recursive: true });

  // Housekeeping first: drop throwaway DBs that crashed runs left on the testing server (older than 2 h, idle, owner
  // dead), and generated types, so typecheck sees what a fresh checkout has.
  const sweepStart = Date.now();
  clearGeneratedTypes(PROJECT_ROOT);
  try {
    const { dropped, kept, droppedRoles } = await withLock("testing-db-sweep", () => sweepOrphanDbs());
    const old = kept.filter((k) => k.reason !== "young").length;
    console.log(`✓ sweep            ${secs(Date.now() - sweepStart).padStart(6)}  dropped ${dropped.length} orphaned db(s) and ${droppedRoles.length} role(s), kept ${old} old but owned/in use; generated types cleared`);
  } catch (err) {
    if (!(err instanceof LockBusyError)) throw err;
    console.log(`- sweep            ${secs(Date.now() - sweepStart).padStart(6)}  skipped: another run is sweeping; generated types cleared`);
  }

  console.log(deploy.run ? `deploy tests: run (${deploy.reason})` : `deploy tests: skipped (${deploy.reason})`);
  for (const stage of stagesFor(deploy.run ? "ran" : "skipped")) {
    const t0 = Date.now();
    const logFile = join(runDir, `${stage.replaceAll(":", "-")}.log`);
    const { code, output } = await runCaptured("pnpm", ["run", stage], logFile);
    const took = secs(Date.now() - t0).padStart(6);
    results.push({ name: stage, ok: code === 0, seconds: Math.round((Date.now() - t0) / 100) / 10 });
    if (code !== 0) {
      console.log(`✗ ${stage.padEnd(16)} ${took}  FAILED (log: ${logFile})`);
      console.log(output.split("\n").slice(-60).join("\n"));
      console.log(`ci FAILED at ${stage} after ${secs(Date.now() - started)}`);
      return 1;
    }
    console.log(`✓ ${stage.padEnd(16)} ${took}  ${summarize(stage, output)}`);
  }
  console.log(`ci passed in ${secs(Date.now() - started)} (logs: ${runDir})`);
  return 0;
}

/** A short, stage-specific detail for the summary line, e.g. "15 passed". */
function summarize(stage: string, output: string): string {
  const vitest = /Tests\s+(.+?)\s*\(\d+\)/.exec(output)?.[1] ?? /Tests\s+([^\n]+)/.exec(output)?.[1];
  if (stage.startsWith("test:unit") || stage.startsWith("test:integration")) return vitest?.trim() ?? "";
  if (stage === "test:e2e" || stage === "test:visual") {
    const passed = /(\d+) passed/.exec(output)?.[1];
    const skipped = /(\d+) skipped/.exec(output)?.[1];
    return [passed && `${passed} passed`, skipped && `${skipped} skipped`].filter(Boolean).join(", ");
  }
  if (stage === "migrations") return /migrations ok: (.+)/.exec(output)?.[1] ?? "ok";
  return "ok";
}

type ComposeRow = { Service: string; Name: string; Image: string; State: string; Health: string; Publishers?: { PublishedPort: number }[] };

const ENVS = [
  { env: "development", db: "db-dev", app: "app-dev", appPort: 3000 },
  { env: "testing", db: "db-test", app: "app-test", appPort: 3100 },
  { env: "production", db: "db-prod", app: "app-prod", appPort: 3200 },
] as const;

/** From the app's own log: an hour back, because it writes the counts at least that often. */
function emailCounts(container: string | undefined): EmailCounts | null {
  if (!container) return null;
  const logs = spawnSync("docker", ["logs", "--since", "65m", container], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return lastEmailCounts(`${logs.stdout ?? ""}\n${logs.stderr ?? ""}`);
}

async function appHealth(port: number, host = "127.0.0.1", counts: EmailCounts | null = null): Promise<string> {
  try {
    const res = await fetch(`http://${host}:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json()) as { status?: string; version?: string; db?: string; tombstonePurge?: { lastDrainedAt?: string | null }; email?: unknown };
    return `${res.status} ${body.status ?? "?"} db=${body.db ?? "?"} version=${body.version ?? "?"} ${purgeLabel(body.tombstonePurge?.lastDrainedAt, new Date())} ${emailLabel(body.email, counts)}`;
  } catch {
    return "down";
  }
}

/** CLK-181: app-prod is published on [::1] as well (browsers dial it first for hourglass.localhost). Who holds it, and does it serve the same version? */
async function printSecondFamily(port: number, ipv4Line: string): Promise<void> {
  const line = await appHealth(port, "[::1]");
  const owner = await portOwnerFacts(APP["app-prod"], `http://[::1]:${port}`).then(classifyPortOwner, (err: Error) => `unreadable: ${err.message}`);
  const warning = owner === "foreign" ? "FOREIGN: held by something other than app-prod, see docs/operations.md (CLK-181)" : familyMismatch([ipv4Line, line]);
  console.log(`  ${"".padEnd(12)} ${"".padEnd(28)} app [::1]:${port} ${line} (${owner})${warning ? ` !! ${warning}` : ""}`);
}

async function status(): Promise<number> {
  const ps = spawnSync("docker", ["compose", "-f", "infra/docker-compose.yml", "-f", "infra/docker-compose.app-dev.yml", "ps", "--all", "--format", "json"], { cwd: PROJECT_ROOT });
  if (ps.status !== 0) {
    console.error(maskSecrets(ps.stderr.toString()));
    return 1;
  }
  const rows: ComposeRow[] = ps.stdout
    .toString()
    .split("\n")
    .filter((l) => l.trim())
    .flatMap((l) => {
      const parsed = JSON.parse(l) as ComposeRow | ComposeRow[];
      return Array.isArray(parsed) ? parsed : [parsed];
    });
  const byService = new Map(rows.map((r) => [r.Service, r]));

  console.log("containers (compose project clockify)");
  for (const r of rows) console.log(`  ${r.Service.padEnd(10)} ${r.Image.padEnd(28)} ${r.State}${r.Health ? ` (${r.Health})` : ""}`);

  const images = spawnSync("docker", ["images", "hourglass", "--format", "{{.Repository}}:{{.Tag}}  {{.CreatedSince}}"]).stdout?.toString().trim();
  console.log(`app images\n  ${images ? images.split("\n").join("\n  ") : "(none built yet)"}`);

  // CLK-45: which commit each environment serves against its branch tip (pnpm pipeline cd keeps them equal).
  console.log("continuous deploy (origin tip as of the last fetch vs the commit /api/health reports)");
  for (const line of await cdStatusLines()) console.log(`  ${line}`);

  console.log("health");
  for (const e of ENVS) {
    const db = byService.get(e.db);
    const dbState = db ? `${db.State}${db.Health ? `/${db.Health}` : ""}` : "missing";
    const app = await appHealth(e.appPort, undefined, emailCounts(byService.get(e.app)?.Name));
    console.log(`  ${e.env.padEnd(12)} db ${e.db.padEnd(8)} ${dbState.padEnd(16)} app :${e.appPort} ${app}`);
    if (e.env === "production") await printSecondFamily(e.appPort, app);
  }
  // CLK-2: which branch and commit each deployed environment runs.
  console.log("deployed");
  for (const line of await deployedVersions()) console.log(`  ${line}`);
  return 0;
}

const command = process.argv[2];
// The commands that can deploy or change a launchd agent. lib/command-args.ts parses their arguments first; none of these handlers sees argv.
const guarded: CommandHandlers = {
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
};
const handlers: Record<string, () => Promise<number>> = {
  ci,
  preview: () => previewCommand(process.argv.slice(3)),
  status,
  // CLK-246: scripts/lib/nightly.ts (docs/operations.md, "Deploy tests").
  nightly: () => nightlyCommand(process.argv.slice(3)),
};

const refuse = (message: string) => console.error(maskSecrets(message));
const handler = !command ? undefined : isGuardedCommand(command) ? () => runGuarded(command, process.argv.slice(3), guarded, refuse) : handlers[command];
if (!handler) {
  console.error("usage: pnpm pipeline <ci | preview | status | preflight | deploy | rollback | cd | cd-once | cd:install | cd:uninstall | deploy-dev | nightly | nightly:install | nightly:uninstall>");
  process.exit(2);
}
try {
  process.exit(await handler());
} catch (err) {
  console.error(maskSecrets(`pipeline ${command} failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`));
  process.exit(1);
}
