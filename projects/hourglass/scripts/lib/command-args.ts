// The arguments of every pipeline command that can deploy (CLK-320). Pure: no I/O. scripts/pipeline.ts parses here
// before any handler runs, and a handler takes the result, never argv.
import { PAIRS, type CdEnv, type CycleOptions, isCdEnv } from "./cd/plan";
import type { DeployTarget } from "./deploy/history";

export type CdArgs = CycleOptions & { once: boolean; unpin?: CdEnv };

export type CommandArgs = {
  deploy: { env: DeployTarget; allowBranch: boolean };
  rollback: { env: "production" };
  "deploy-dev": { sha?: string };
  cd: CdArgs;
  "cd-once": CdArgs;
  "cd:install": { dryRun: boolean };
  "cd:uninstall": { dryRun: boolean };
};
export type GuardedCommand = keyof CommandArgs;
export type CommandHandlers = { [C in GuardedCommand]: (args: CommandArgs[C]) => Promise<number> };

export type Option = { kind: "flag" } | { kind: "value" | "values"; takes: string; accepts: readonly string[] | RegExp };

const FLAG: Option = { kind: "flag" };
const env = (kind: "value" | "values", names: readonly string[]): Option => ({
  kind,
  accepts: names,
  takes: names.length > 1 ? `one of ${names.join(", ")}` : names[0]!,
});
const CD_ENVS = PAIRS.map((p) => p.env);
const CD_ONCE: Record<string, Option> = { "--retry": FLAG, "--dry-run": FLAG, "--only": env("values", CD_ENVS) };
const INSTALL: Record<string, Option> = { "--dry-run": FLAG };

export const COMMANDS: Record<GuardedCommand, { usage: string; options: Record<string, Option> }> = {
  deploy: {
    usage: "deploy --env production | deploy --env testing [--allow-branch]",
    options: { "--env": env("value", ["testing", "production"]), "--allow-branch": FLAG },
  },
  rollback: { usage: "rollback --env production", options: { "--env": env("value", ["production"]) } },
  "deploy-dev": {
    usage: "deploy-dev [--sha <commit on origin/dev>]",
    options: { "--sha": { kind: "value", takes: "a commit on origin/dev", accepts: /^[0-9a-f]{7,40}$|^refs\/remotes\/origin\/dev$/ } },
  },
  cd: {
    usage: "cd [--once [--dry-run]] [--only <env>]... [--retry] | cd --unpin <env>",
    options: { "--once": FLAG, ...CD_ONCE, "--unpin": env("value", CD_ENVS) },
  },
  "cd-once": { usage: "cd-once [--dry-run] [--only <env>]... [--retry]", options: CD_ONCE },
  "cd:install": { usage: "cd:install [--dry-run]", options: INSTALL },
  "cd:uninstall": { usage: "cd:uninstall [--dry-run]", options: INSTALL },
};

const envArg = (flag: string, value: string) => `${flag} takes one of ${CD_ENVS.join(", ")}, not "${value}"`;

/**
 * `--once`, `--retry`, `--dry-run` (with --once), `--only <env>` (repeatable), `--unpin <env>` (alone). Environment
 * names must be one of the three fixed ones.
 */
export function parseCdArgs(args: readonly string[]): CdArgs | string {
  const out: CdArgs = { once: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--once") out.once = true;
    else if (a === "--retry") out.retry = true;
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--only" || a === "--unpin") {
      const value = args[++i] ?? "";
      if (!isCdEnv(value)) return envArg(a, value);
      if (a === "--unpin") out.unpin = value;
      else out.only = [...(out.only ?? []), value];
    } else return `unknown argument ${a}`;
  }
  if (out.dryRun && !out.once) return "--dry-run goes with --once: `pnpm run pipeline cd --once --dry-run`";
  if (out.unpin && (out.once || out.only || out.retry || out.dryRun)) return "--unpin <env> takes no other arguments";
  return out;
}

function parseDeploy(args: readonly string[]): CommandArgs["deploy"] | string {
  const i = args.indexOf("--env");
  const value = i >= 0 ? args[i + 1] : "production";
  if (value !== "testing" && value !== "production") return `--env must be testing or production, not ${value ?? "(missing)"}`;
  return { env: value, allowBranch: args.includes("--allow-branch") };
}

function parseDeployDev(args: readonly string[]): CommandArgs["deploy-dev"] | string {
  const i = args.indexOf("--sha");
  const want = i >= 0 ? args[i + 1] : "refs/remotes/origin/dev";
  if (!want || !/^[0-9a-f]{7,40}$|^refs\/remotes\/origin\/dev$/.test(want)) {
    return "usage: pnpm run pipeline deploy-dev [--sha <commit on origin/dev>]";
  }
  return i >= 0 ? { sha: want } : {};
}

const parseInstall = (args: readonly string[]) => ({ dryRun: args.includes("--dry-run") });

const PARSERS: { [C in GuardedCommand]: (args: readonly string[]) => CommandArgs[C] | string } = {
  deploy: parseDeploy,
  rollback: () => ({ env: "production" }),
  "deploy-dev": parseDeployDev,
  cd: parseCdArgs,
  "cd-once": (args) => parseCdArgs(["--once", ...args]),
  "cd:install": parseInstall,
  "cd:uninstall": parseInstall,
};

export const isGuardedCommand = (command: string): command is GuardedCommand => Object.hasOwn(PARSERS, command);

/** What the handler gets, or why the command is refused. */
export function parseCommandArgs<C extends GuardedCommand>(command: C, args: readonly string[]): CommandArgs[C] | string {
  return PARSERS[command](args);
}

/** The one way from argv to a command that can deploy: a refusal is reported, exits 2 and calls no handler. */
export async function runGuarded<C extends GuardedCommand>(
  command: C,
  args: readonly string[],
  handlers: CommandHandlers,
  report: (message: string) => void,
): Promise<number> {
  const parsed = parseCommandArgs(command, args);
  if (typeof parsed === "string") {
    report(parsed);
    return 2;
  }
  return handlers[command](parsed);
}
