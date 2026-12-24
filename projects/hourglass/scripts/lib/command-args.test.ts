// CLK-320: a command that can deploy refuses everything it does not understand. Only the parser and the dispatch run
// here, the dispatch with fake handlers: nothing in this file starts scripts/pipeline.ts or calls a real deploy.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, type CommandHandlers, type GuardedCommand, type Option, parseCommandArgs, runGuarded } from "./command-args";

type Row = { command: GuardedCommand; args: string[]; label: string };
const row = (command: GuardedCommand, ...args: string[]): Row => ({ command, args, label: [command, ...args.map((a) => a || '""')].join(" ") });

const VALID: [Row, object][] = [
  [row("deploy", "--env", "production"), { env: "production", allowBranch: false, firstDeploy: false }],
  [row("deploy", "--env", "production", "--first-production-deploy"), { env: "production", allowBranch: false, firstDeploy: true }],
  [row("deploy", "--env", "testing"), { env: "testing", allowBranch: false, firstDeploy: false }],
  [row("deploy", "--env", "testing", "--allow-branch"), { env: "testing", allowBranch: true, firstDeploy: false }],
  [row("deploy", "--allow-branch", "--env", "testing"), { env: "testing", allowBranch: true, firstDeploy: false }],
  [row("rollback", "--env", "production"), { env: "production" }],
  [row("rollback", "--env", "production", "--to", "4a3e4dfab2b9"), { env: "production", to: "4a3e4dfab2b9" }],
  [row("preflight"), {}],
  [row("deploy-dev"), {}],
  [row("deploy-dev", "--sha", "0123abc"), { sha: "0123abc" }],
  [row("deploy-dev", "--sha", "refs/remotes/origin/dev"), { sha: "refs/remotes/origin/dev" }],
  [row("cd"), { once: false }],
  [row("cd", "--once"), { once: true }],
  [row("cd", "--once", "--dry-run"), { once: true, dryRun: true }],
  [row("cd", "--only", "development", "--only", "testing", "--retry"), { once: false, only: ["development", "testing"], retry: true }],
  [row("cd", "--unpin", "production"), { once: false, unpin: "production" }],
  [row("cd-once"), { once: true }],
  [row("cd-once", "--dry-run"), { once: true, dryRun: true }],
  [row("cd-once", "--only", "testing", "--retry"), { once: true, only: ["testing"], retry: true }],
  [row("cd:install"), { dryRun: false }],
  [row("cd:install", "--dry-run"), { dryRun: true }],
  [row("cd:uninstall"), { dryRun: false }],
  [row("cd:uninstall", "--dry-run"), { dryRun: true }],
  [row("nightly:install"), { dryRun: false }],
  [row("nightly:install", "--dry-run"), { dryRun: true }],
  [row("nightly:uninstall"), { dryRun: false }],
  [row("nightly:uninstall", "--dry-run"), { dryRun: true }],
];

type Refused = Row & { bad: string };
const refused = (bad: string, command: GuardedCommand, ...args: string[]): Refused => ({ ...row(command, ...args), bad });

/** The typos generated for one option of an accepted command line. */
function mistyped(command: GuardedCommand, name: string, option: Option): Refused[] {
  const base = VALID.find(([r]) => r.command === command && r.args.includes(name))?.[0];
  if (!base) throw new Error(`add a VALID row for ${command} ${name}`);
  const at = base.args.indexOf(name);
  const width = option.kind === "flag" ? 1 : 2;
  const value = base.args.slice(at + 1, at + width);
  const rest = [...base.args.slice(0, at), ...base.args.slice(at + width)];
  const instead = (bad: string, ...part: string[]) => refused(bad, command, ...base.args.slice(0, at), ...part, ...base.args.slice(at + width));
  const misspelled = new Set([name.slice(1), name.toUpperCase(), `--${name[2]!.toUpperCase()}${name.slice(3)}`]);
  for (let k = 2; k < name.length; k++) {
    misspelled.add(name.slice(0, k) + name.slice(k + 1));
    if (k + 1 < name.length) misspelled.add(name.slice(0, k) + name[k + 1] + name[k] + name.slice(k + 2));
  }
  misspelled.delete(name);
  const eq = `${name}=${value[0] ?? "true"}`;
  const out = [instead(eq, eq), ...[...misspelled].map((m) => instead(m, m, ...value))];
  if (option.kind !== "values") out.push(refused(name, command, ...base.args, name, ...value));
  if (option.kind === "flag") return out;
  return [
    ...out,
    instead(name, name),
    refused(name, command, ...rest, name),
    instead(name, name, ""),
    instead("staging", name, "staging"),
    instead(value[0]!.toUpperCase(), name, value[0]!.toUpperCase()),
  ];
}

const strayWords = ({ command, args }: Row): Refused[] => [
  refused("oops", command, "oops", ...args),
  refused("oops", command, ...args, "oops"),
  refused("testing", command, ...args, "testing"),
  refused("production", command, "production", ...args),
  refused("--", command, "--", ...args),
  refused("--", command, ...args, "--"),
];

const REPORTED: Refused[] = [
  refused("--env", "deploy"),
  refused("--env", "rollback"),
  refused("testing", "deploy", "testing"),
  refused("--env=testing", "deploy", "--env=testing"),
  refused("--", "deploy", "--", "--env", "testing"),
  refused("--evn", "deploy", "--evn", "testing"),
  refused("--dry-run", "deploy", "--dry-run"),
  refused("--env", "deploy", "--allow-branch"),
  refused("--allow-branch", "deploy", "--env", "production", "--allow-branch"),
  refused("--first-production-deploy", "deploy", "--env", "testing", "--first-production-deploy"),
  refused("--env", "deploy", "--first-production-deploy"),
  refused("--env", "preflight", "--env", "production"),
  refused("testing", "rollback", "--env", "testing"),
  refused("--env", "rollback", "--to", "4a3e4dfab2b9"),
  refused("4a3e4df", "rollback", "--env", "production", "--to", "4a3e4df"),
  refused("main", "rollback", "--env", "production", "--to", "main"),
  refused("--dryrun", "cd:install", "--dryrun"),
  refused("--dryrun", "nightly:install", "--dryrun"),
  refused("--dryrun", "nightly:uninstall", "--dryrun"),
  refused("--once", "cd-once", "--once"),
  refused("--dry-run", "cd", "--dry-run"),
  refused("--unpin", "cd", "--unpin", "production", "--retry"),
];

const TABLE: Refused[] = [
  ...new Map(
    [
      ...REPORTED,
      ...Object.entries(COMMANDS).flatMap(([command, { options }]) =>
        Object.entries(options).flatMap(([name, option]) => mistyped(command as GuardedCommand, name, option)),
      ),
      ...VALID.flatMap(([r]) => strayWords(r)),
    ].map((r) => [r.label, r]),
  ).values(),
];

describe("parseCommandArgs", () => {
  it.each(TABLE)("refuses $label", ({ command, args, bad }) => {
    const result = parseCommandArgs(command, args);
    expect(result).toEqual(expect.stringContaining(bad));
    expect(result).toEqual(expect.stringContaining(`usage: pnpm run pipeline ${command}`));
  });

  it.each(VALID)("accepts $label", ({ command, args }, expected) => {
    expect(parseCommandArgs(command, args)).toEqual(expected);
  });

  it("shows the right form of `=` and of `--`", () => {
    expect(parseCommandArgs("deploy", ["--env=testing"])).toMatch(/write --env testing/);
    expect(parseCommandArgs("deploy", ["--", "--env", "testing"])).toMatch(/without "--"/);
  });

  it.each(["deploy", "rollback"] as const)("bare %s says who is on production and how to name it", (command) => {
    const message = parseCommandArgs(command, []);
    expect(message).toMatch(/PRODUCTION, which has paying customers\. Nothing was done\./);
    expect(message).toContain(`pnpm run pipeline ${command} --env production`);
  });

  it("no accepted command reaches production without naming it, except cd without --only", () => {
    for (const { command, args, label } of [...VALID.map(([r]) => r), ...TABLE]) {
      const result = parseCommandArgs(command, args);
      if (typeof result === "string") continue;
      const { env, only, unpin } = result as { env?: string; only?: string[]; unpin?: string };
      const cd = command === "cd" || command === "cd-once";
      const reaches = cd ? (unpin ? unpin === "production" : (only?.includes("production") ?? true)) : env === "production";
      if (reaches) expect(args.includes("production") || (cd && !args.includes("--only")), label).toBe(true);
    }
  });
});

const fakes = () => {
  const fake = () => vi.fn(async () => 0);
  return {
    deploy: fake(),
    rollback: fake(),
    preflight: fake(),
    "deploy-dev": fake(),
    cd: fake(),
    "cd-once": fake(),
    "cd:install": fake(),
    "cd:uninstall": fake(),
    "nightly:install": fake(),
    "nightly:uninstall": fake(),
  } satisfies CommandHandlers;
};

describe("runGuarded", () => {
  it.each(TABLE)("$label: exit 2 and no handler runs", async ({ command, args }) => {
    const handlers = fakes();
    const report = vi.fn();
    expect(await runGuarded(command, args, handlers, report)).toBe(2);
    for (const handler of Object.values(handlers)) expect(handler).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledOnce();
  });

  it.each(VALID)("$label: its own handler gets the parsed result", async ({ command, args }, expected) => {
    const handlers = fakes();
    expect(await runGuarded(command, args, handlers, vi.fn())).toBe(0);
    expect(handlers[command]).toHaveBeenCalledWith(expected);
  });

  // pipeline.ts runs at module level, so it cannot be imported: its use of the dispatch is checked on its source.
  it("pipeline.ts reaches a guarded command only through runGuarded", () => {
    const source = readFileSync(join(import.meta.dirname, "..", "pipeline.ts"), "utf8");
    expect(source).toContain("runGuarded(command, process.argv.slice(3), guarded, refuse)");
    expect(source.match(/process\.argv(\.slice\(3\)|\[2\])?/g)).toEqual([
      "process.argv.slice(3)", // ci: parseCiArgs
      "process.argv[2]",
      "process.argv.slice(3)", // preview
      "process.argv.slice(3)", // nightly, which refuses all but --dry-run itself
      "process.argv.slice(3)", // runGuarded
    ]);
    expect(source).not.toMatch(/\b(cdCommand|cdInstall|cdUninstall|deployDevCommand|deploy|rollback|preflightCommand|nightlyInstall|nightlyUninstall)\(/);
  });
});
