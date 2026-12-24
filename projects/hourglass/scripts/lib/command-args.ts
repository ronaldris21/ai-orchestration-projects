// The arguments of every pipeline command that can deploy or changes a launchd agent (CLK-320). Parsing does no I/O. scripts/pipeline.ts parses
// here before any handler runs, and a handler takes the result, never argv.
import { PAIRS, type CdEnv, type CycleOptions } from "./cd/plan";
import type { DeployTarget } from "./deploy/history";

export type CdArgs = CycleOptions & { once: boolean; unpin?: CdEnv };

export type InstallArgs = { dryRun: boolean };
export type CommandArgs = {
  deploy: { env: DeployTarget; allowBranch: boolean; firstDeploy: boolean };
  rollback: { env: "production"; to?: string };
  preflight: Record<string, never>;
  "deploy-dev": { sha?: string };
  cd: CdArgs;
  "cd-once": CdArgs;
  "cd:install": InstallArgs;
  "cd:uninstall": InstallArgs;
  "nightly:install": InstallArgs;
  "nightly:uninstall": InstallArgs;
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
    usage: "deploy --env production [--first-production-deploy] | deploy --env testing [--allow-branch]",
    options: { "--env": env("value", ["testing", "production"]), "--allow-branch": FLAG, "--first-production-deploy": FLAG },
  },
  rollback: {
    usage: "rollback --env production [--to <commit>]",
    options: { "--env": env("value", ["production"]), "--to": { kind: "value", takes: "a commit, 12 to 40 hex characters", accepts: /^[0-9a-f]{12,40}$/ } },
  },
  preflight: { usage: "preflight", options: {} },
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
  "nightly:install": { usage: "nightly:install [--dry-run]", options: INSTALL },
  "nightly:uninstall": { usage: "nightly:uninstall [--dry-run]", options: INSTALL },
};

/** `--name value` only. Refused: unknown option, extra word, repeat (except a `values` option), missing or bad value, `=`. */
export function parseOptions(args: readonly string[], spec: Record<string, Option>): Map<string, string[]> | string {
  const out = new Map<string, string[]>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const [name = "", ...tail] = arg.split("=");
    const option = Object.hasOwn(spec, name) ? spec[name] : undefined;
    if (!option) return `unknown argument ${arg}${arg === "--" ? ': give the options without "--"' : ""}`;
    if (tail.length) return `${arg} is not accepted: write ${option.kind === "flag" ? name : `${name} ${tail.join("=") || "<value>"}`}`;
    if (out.has(name) && option.kind !== "values") return `${name} is given more than once`;
    const values = out.get(name) ?? [];
    out.set(name, values);
    if (option.kind === "flag") continue;
    const value = args[++i] ?? "";
    const valid = option.accepts instanceof RegExp ? option.accepts.test(value) : option.accepts.includes(value);
    if (!valid) return `${name} takes ${option.takes}, not "${value}"`;
    values.push(value);
  }
  return out;
}

/**
 * `--once`, `--retry`, `--dry-run` (with --once), `--only <env>` (repeatable), `--unpin <env>` (alone). `cd-once` has
 * `once` already and takes neither `--once` nor `--unpin`.
 */
export function parseCdArgs(args: readonly string[], command: "cd" | "cd-once" = "cd"): CdArgs | string {
  const options = parseOptions(args, COMMANDS[command].options);
  if (typeof options === "string") return options;
  const out: CdArgs = { once: command === "cd-once" || options.has("--once") };
  const only = options.get("--only") as CdEnv[] | undefined;
  const unpin = options.get("--unpin")?.[0] as CdEnv | undefined;
  if (options.has("--retry")) out.retry = true;
  if (options.has("--dry-run")) out.dryRun = true;
  if (only) out.only = only;
  if (unpin) out.unpin = unpin;
  if (out.dryRun && !out.once) return "--dry-run goes with --once: `pnpm run pipeline cd --once --dry-run`";
  if (unpin && options.size > 1) return "--unpin <env> takes no other arguments";
  return out;
}

function parseDeploy(args: readonly string[]): CommandArgs["deploy"] | string {
  const options = parseOptions(args, COMMANDS.deploy.options);
  if (typeof options === "string") return options;
  const target = options.get("--env")?.[0] as DeployTarget | undefined;
  const allowBranch = options.has("--allow-branch");
  if (!target) {
    return "--env is missing. `pnpm run pipeline deploy --env production` ships the clean main tip to testing, then to PRODUCTION, which has paying customers. Nothing was done.";
  }
  if (allowBranch && target !== "testing") return "--allow-branch goes with --env testing only";
  const firstDeploy = options.has("--first-production-deploy");
  if (firstDeploy && target !== "production") return "--first-production-deploy goes with --env production only";
  return { env: target, allowBranch, firstDeploy };
}

function parseRollback(args: readonly string[]): CommandArgs["rollback"] | string {
  const options = parseOptions(args, COMMANDS.rollback.options);
  if (typeof options === "string") return options;
  if (!options.has("--env")) {
    return "--env is missing. `pnpm run pipeline rollback --env production` puts the previous release back on PRODUCTION, which has paying customers. Nothing was done.";
  }
  return { env: "production", to: options.get("--to")?.[0] };
}

function parseDeployDev(args: readonly string[]): CommandArgs["deploy-dev"] | string {
  const options = parseOptions(args, COMMANDS["deploy-dev"].options);
  if (typeof options === "string") return options;
  const sha = options.get("--sha")?.[0];
  return sha ? { sha } : {};
}

const parseInstall = (args: readonly string[]): InstallArgs | string => {
  const options = parseOptions(args, INSTALL);
  return typeof options === "string" ? options : { dryRun: options.has("--dry-run") };
};

const PARSERS: { [C in GuardedCommand]: (args: readonly string[]) => CommandArgs[C] | string } = {
  deploy: parseDeploy,
  rollback: parseRollback,
  preflight: ([extra]) => (extra === undefined ? {} : `unknown argument ${extra}`),
  "deploy-dev": parseDeployDev,
  cd: parseCdArgs,
  "cd-once": (args) => parseCdArgs(args, "cd-once"),
  "cd:install": parseInstall,
  "cd:uninstall": parseInstall,
  "nightly:install": parseInstall,
  "nightly:uninstall": parseInstall,
};

export const isGuardedCommand = (command: string): command is GuardedCommand => Object.hasOwn(PARSERS, command);

/** What the handler gets, or why the command is refused. */
export function parseCommandArgs<C extends GuardedCommand>(command: C, args: readonly string[]): CommandArgs[C] | string {
  const parsed = PARSERS[command](args);
  return typeof parsed === "string" ? `${parsed}\nusage: pnpm run pipeline ${COMMANDS[command].usage}` : parsed;
}

/** The one way from argv to a command that can deploy: a refusal is reported, returns 2 and calls no handler. */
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
