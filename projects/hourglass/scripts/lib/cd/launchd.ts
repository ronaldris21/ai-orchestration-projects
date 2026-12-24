// `pnpm pipeline cd:install | cd:uninstall`: a per-user macOS launchd agent that keeps `pnpm pipeline cd` running
// across logins and reboots. The nightly agent (../nightly.ts) installs through the same code. `--dry-run` writes and
// lints the plist and prints the launchctl commands without running them. Installing is the user's call: the
// orchestrator asks first.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import type { CommandArgs } from "../command-args";
import { PROJECT_ROOT } from "../env";
import { cdPaths } from "./exec";

export const LABEL = "dev.hourglass.cd";

/** Kept running (the cd loop), or started once a day at a local time (the nightly). */
export type Schedule = { keepAlive: true } | { calendar: { Hour: number; Minute: number } };

export type PlistInput = { label: string; node: string; tsxCli: string; root: string; path: string; logFile: string; command?: string; schedule?: Schedule };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A calendar job is not kept alive or run at load, and has no Background type, which would throttle a CI run into timeouts. */
function scheduleXml(s: Schedule): string {
  if ("calendar" in s) {
    return `  <key>RunAtLoad</key>
  <false/>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>${s.calendar.Hour}</integer>
    <key>Minute</key>
    <integer>${s.calendar.Minute}</integer>
  </dict>`;
  }
  return `  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>60</integer>
  <key>ProcessType</key>
  <string>Background</string>`;
}

/** The agent definition. KeepAlive restarts the loop if it exits (a crash, or exit 75 when another cd loop holds the lock); ThrottleInterval spaces restarts. */
/** Where an agent's own output goes, inside its runs folder. */
export const launchdLog = (runsDir: string): string => join(runsDir, "launchd.log");

export function launchdPlist(p: PlistInput): string {
  const args = [p.node, p.tsxCli, "scripts/pipeline.ts", p.command ?? "cd"].map((a) => `    <string>${esc(a)}</string>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${esc(p.label)}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>WorkingDirectory</key>
  <string>${esc(p.root)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${esc(p.path)}</string>
  </dict>
${scheduleXml(p.schedule ?? { keepAlive: true })}
  <key>StandardOutPath</key>
  <string>${esc(p.logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${esc(p.logFile)}</string>
</dict>
</plist>
`;
}

/** Install paths that a pool or agent may reset to another branch at any time; the agent must not run from them. */
export const EPHEMERAL = [/\/\.treehouse\//, /\/\.claude\/worktrees\//, /\/hourglass-cd\/[^/]+\/worktrees\//];

const which = (cmd: string) => {
  const r = spawnSync("/usr/bin/which", [cmd], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
};

export type Agent = { label: string; command: string; schedule: Schedule; runsDir: string };

function plistInput(agent: Agent): PlistInput {
  const tsxCli = join(PROJECT_ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  if (!existsSync(tsxCli)) throw new Error(`missing ${tsxCli}: run pnpm install first`);
  // launchd starts with a bare PATH: give it the directories of the tools the agents run (node, pnpm, git, docker).
  const dirs = [dirname(process.execPath), ...["pnpm", "git", "docker"].map(which).filter(Boolean).map((p) => dirname(p)), "/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  return {
    label: agent.label,
    node: process.execPath,
    tsxCli,
    root: PROJECT_ROOT,
    path: [...new Set(dirs)].join(":"),
    logFile: launchdLog(agent.runsDir),
    command: agent.command,
    schedule: agent.schedule,
  };
}

const plistPath = (label: string) => join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
const domain = () => `gui/${userInfo().uid}`;
const isLoaded = (label: string) => spawnSync("launchctl", ["print", `${domain()}/${label}`], { stdio: "ignore" }).status === 0;

function show(cmd: string[], dryRun: boolean): number {
  console.log(`${dryRun ? "would run" : "running"}: ${cmd.join(" ")}`);
  if (dryRun) return 0;
  return spawnSync(cmd[0]!, cmd.slice(1), { stdio: "inherit" }).status ?? 1;
}

export async function installAgent(agent: Agent, { dryRun }: CommandArgs["cd:install"]): Promise<number> {
  const input = plistInput(agent);
  if (!dryRun && EPHEMERAL.some((re) => re.test(`${input.root}/`))) {
    console.error(`refusing to install from ${input.root}: a worktree slot can be reset to another branch. Run it from the main checkout.`);
    return 1;
  }
  const target = dryRun ? join(agent.runsDir, `${agent.label}.plist`) : plistPath(agent.label);
  mkdirSync(dirname(target), { recursive: true });
  mkdirSync(dirname(input.logFile), { recursive: true });
  writeFileSync(target, launchdPlist(input));
  execFileSync("plutil", ["-lint", target], { stdio: "inherit" });
  console.log(`${dryRun ? "dry run: wrote" : "wrote"} ${target}\n  runs: ${input.node} ${input.tsxCli} scripts/pipeline.ts ${agent.command}\n  in:   ${input.root}\n  log:  ${input.logFile}`);
  if (isLoaded(agent.label)) show(["launchctl", "bootout", `${domain()}/${agent.label}`], dryRun);
  const code = show(["launchctl", "bootstrap", domain(), dryRun ? plistPath(agent.label) : target], dryRun);
  if (!dryRun && code === 0) console.log(`installed. Check it with: launchctl print ${domain()}/${agent.label}  ·  tail -f ${input.logFile}`);
  return code;
}

export async function uninstallAgent(label: string, { dryRun }: CommandArgs["cd:uninstall"]): Promise<number> {
  const loaded = isLoaded(label);
  console.log(`${label} is ${loaded ? "loaded" : "not loaded"} in ${domain()}; plist ${existsSync(plistPath(label)) ? "present" : "absent"} at ${plistPath(label)}`);
  if (loaded) {
    const code = show(["launchctl", "bootout", `${domain()}/${label}`], dryRun);
    if (code !== 0) return code;
  }
  if (existsSync(plistPath(label))) {
    console.log(`${dryRun ? "would remove" : "removing"} ${plistPath(label)}`);
    if (!dryRun) rmSync(plistPath(label));
  }
  return 0;
}

export const cdInstall = (args: CommandArgs["cd:install"]): Promise<number> =>
  installAgent({ label: LABEL, command: "cd", schedule: { keepAlive: true }, runsDir: cdPaths().runs }, args);
export const cdUninstall = (args: CommandArgs["cd:uninstall"]): Promise<number> => uninstallAgent(LABEL, args);
