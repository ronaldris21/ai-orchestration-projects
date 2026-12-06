// PreToolUse hook (repo .claude/settings.json, Bash): refuses shell commands that would recreate, stop or remove
// db-prod outside `pnpm run pipeline deploy` (CLK-68). A plain `docker compose up -d` recreates every service whose
// settings differ from that checkout's compose file, db-prod included; between a dev merge and its release the dev
// checkouts' file differs from what db-prod runs. The deploy's own docker calls don't pass through this hook.
// Runs with plain `node` (type stripping): no imports from the project, no non-erasable TypeScript.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const PROD_DB = "db-prod";
const PROD_DB_CONTAINER = "clockify-db-prod-1";
/** Compose subcommands that create, recreate, stop or remove containers. */
const MUTATING = new Set(["up", "create", "down", "stop", "restart", "kill", "rm", "pause"]);
const GLOBAL_VALUE_FLAGS = new Set(["-f", "--file", "-p", "--project-name", "--profile", "--env-file", "--project-directory", "--ansi", "--progress", "--parallel"]);
const SUB_VALUE_FLAGS = new Set(["--scale", "-t", "--timeout", "--wait-timeout", "--pull", "--exit-code-from", "--attach", "--no-attach", "-s", "--signal"]);
const DOCKER_CONTAINER_CMDS = new Set(["rm", "stop", "restart", "kill", "update", "pause"]);

const HINT =
  "Production changes only through `pnpm run pipeline deploy` (docs/operations.md → Memory guards). " +
  "For development or testing, name the service and pass --no-deps (e.g. `docker compose -f infra/docker-compose.yml up -d --no-deps db-test`); " +
  "to change a dev/test container's memory live, use `docker update` on clockify-db-dev-1 or clockify-db-test-1.";

const unquote = (t: string) => t.replace(/^['"]|['"]$/g, "");

/** Splits a command line into simple commands (on ; && || | and newlines) and each into words, quotes dropped. */
export function segments(command: string): string[][] {
  return command
    .split(/\|\||&&|[;|\n]/)
    .map((s) => s.trim().split(/\s+/).filter(Boolean).map(unquote))
    .filter((w) => w.length > 0);
}

/** Whether a compose invocation is this project's (compose project `clockify`, files under hourglass's infra/). */
function isOurProject(words: string[], cwd: string): boolean {
  const text = words.join(" ");
  if (/(^|\s)(-p|--project-name)(\s+|=)clockify(\s|$)/.test(text) || /COMPOSE_PROJECT_NAME=clockify\b/.test(text)) return true;
  if (/(^|[\s=/])infra\/docker-compose(\.app-dev)?\.ya?ml\b/.test(text) || /COMPOSE_FILE=\S*infra\/docker-compose/.test(text)) return true;
  if (!/hourglass\/infra\/?$/.test(cwd)) return false;
  const hasFile = words.some((w) => w === "-f" || w === "--file" || w.startsWith("--file="));
  return !hasFile || /(^|\s)(-f|--file)(\s+|=)(\.\/)?docker-compose(\.app-dev)?\.ya?ml\b/.test(text);
}

/** The compose subcommand and its arguments, after the global flags; null when the words aren't a compose call. */
function composeCall(words: string[]): { sub: string; args: string[] } | null {
  let i = words.findIndex((w, k) => w === "docker-compose" || (w === "docker" && words[k + 1] === "compose"));
  if (i < 0) return null;
  i += words[i] === "docker" ? 2 : 1;
  while (i < words.length && words[i]!.startsWith("-")) i += GLOBAL_VALUE_FLAGS.has(words[i]!) ? 2 : 1;
  return i < words.length ? { sub: words[i]!, args: words.slice(i + 1) } : null;
}

/** Service names among a subcommand's arguments (flags and their values skipped). */
function servicesOf(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("-")) {
      if (SUB_VALUE_FLAGS.has(a)) i++;
      continue;
    }
    out.push(a);
  }
  return out;
}

function composeReason(words: string[], cwd: string): string | null {
  const call = composeCall(words);
  if (!call || !MUTATING.has(call.sub) || !isOurProject(words, cwd)) return null;
  const services = servicesOf(call.args);
  const noDeps = call.args.includes("--no-deps");
  if (call.sub === "down") return "`docker compose down` stops and removes every container of the project, db-prod included.";
  if (services.length === 0) return `\`docker compose ${call.sub}\` with no service acts on every service, db-prod included${call.sub === "up" || call.sub === "create" ? " (it recreates each one whose settings differ from this checkout's file)" : ""}.`;
  if (services.includes(PROD_DB)) return `\`docker compose ${call.sub} ${PROD_DB}\` changes the production database container.`;
  if ((call.sub === "up" || call.sub === "create") && !noDeps && services.includes("app-prod"))
    return "`docker compose up app-prod` without --no-deps also recreates its dependency db-prod.";
  return null;
}

function dockerReason(words: string[]): string | null {
  const i = words.indexOf("docker");
  if (i < 0 || !DOCKER_CONTAINER_CMDS.has(words[i + 1] ?? "")) return null;
  return words.slice(i + 2).includes(PROD_DB_CONTAINER) ? `\`docker ${words[i + 1]} ${PROD_DB_CONTAINER}\` changes the production database container.` : null;
}

/** Why the command must not run, or null when it can. */
export function composeGuardReason(command: string, cwd = ""): string | null {
  for (const words of segments(command)) {
    const why = composeReason(words, cwd) ?? dockerReason(words);
    if (why) return `compose-guard (CLK-68): ${why} ${HINT}`;
  }
  return null;
}

type HookInput = { tool_name?: string; tool_input?: { command?: string }; cwd?: string };

/** The hook's stdout for one PreToolUse event: a deny decision, or "" to let the call through. */
export function hookOutput(input: HookInput): string {
  if (input.tool_name !== "Bash") return "";
  const reason = composeGuardReason(input.tool_input?.command ?? "", input.cwd ?? "");
  return reason ? JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }) : "";
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const out = hookOutput(JSON.parse(readFileSync(0, "utf8") || "{}") as HookInput);
  if (out) process.stdout.write(`${out}\n`);
}
