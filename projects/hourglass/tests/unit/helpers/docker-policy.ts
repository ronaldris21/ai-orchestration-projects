// Deny-by-default policy for the `docker` stub (tests/unit/fixtures/docker-stub-cli.ts) and the tripwire that scans
// recorded argv. Pure: no I/O, and no process API. checkDocker returns null for an allowed call, else the reason.
export type PolicyCtx = {
  composeFile: string;
  project: string;
  /** Services `up` may name: the stand-in app. */
  services: ReadonlySet<string>;
  /** Services `docker update` may hit. */
  liveServices: ReadonlySet<string>;
  /** Container ID the stub handed out -> its service. */
  refs: ReadonlyMap<string, string>;
};

const PROD = /clockify|db-prod|app-prod/i;

export const namesProd = (argv: readonly string[]): boolean => argv.some((t) => PROD.test(t));

const DIGITS = /^\d+$/;
const PROJECT_LABEL = "label=com.docker.compose.project=";
const SERVICE_LABEL = "label=com.docker.compose.service=";
const ONEOFF_LABEL = "label=com.docker.compose.oneoff=False";

type Parsed = { flags: Map<string, string[]>; positionals: string[] } | string;

/** Splits tokens into flags (with their values) and positionals. `spec` maps each allowed flag to its value count; any other flag is a refusal. */
function parse(verb: string, tokens: readonly string[], spec: Record<string, number>): Parsed {
  const flags = new Map<string, string[]>();
  const positionals: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (!t.startsWith("-")) {
      positionals.push(t);
      continue;
    }
    const arity = spec[t];
    if (arity === undefined) return `${verb} flag ${t} is not allowed`;
    const values = tokens.slice(i + 1, i + 1 + arity);
    if (values.length < arity) return `${verb} flag ${t} needs a value`;
    flags.set(t, [...(flags.get(t) ?? []), ...values]);
    i += arity;
  }
  return { flags, positionals };
}

function checkCompose(tokens: readonly string[], ctx: PolicyCtx): string | null {
  let i = 0;
  const files: string[] = [];
  const projects: string[] = [];
  for (; i < tokens.length && tokens[i]!.startsWith("-"); i++) {
    const t = tokens[i]!;
    if (t !== "-f" && t !== "-p" && t !== "--profile") return `compose flag ${t} is not allowed`;
    const value = tokens[++i];
    if (value === undefined) return `compose flag ${t} needs a value`;
    if (t === "-f") files.push(value);
    if (t === "-p") projects.push(value);
  }
  if (files.length !== 1) return "compose needs exactly one -f <file>";
  if (files[0] !== ctx.composeFile) return `compose -f must be ${ctx.composeFile}, got ${files[0]}`;
  if (projects.length !== 1) return "compose needs exactly one -p <project>";
  if (projects[0] !== ctx.project) return `compose -p must be ${ctx.project}, got ${projects[0]}`;
  const verb = tokens[i];
  const rest = tokens.slice(i + 1);
  if (verb === "ps") return checkComposePs(rest, ctx);
  if (verb === "config") {
    const ok = rest.length === 3 && rest[0] === "--no-env-resolution" && rest[1] === "--format" && rest[2] === "json";
    return ok ? null : "compose config is only allowed as: --no-env-resolution --format json";
  }
  if (verb === "up") return checkComposeUp(rest, ctx);
  return `compose ${verb ?? "(no verb)"} is not allowed`;
}

function checkComposePs(rest: readonly string[], ctx: PolicyCtx): string | null {
  const p = parse("compose ps", rest, { "--all": 0, "--quiet": 0, "--format": 1 });
  if (typeof p === "string") return p;
  const bad = p.positionals.find((s) => !ctx.services.has(s) && !ctx.liveServices.has(s));
  return bad === undefined ? null : `compose ps service ${bad} is not allowed`;
}

function checkComposeUp(rest: readonly string[], ctx: PolicyCtx): string | null {
  const p = parse("compose up", rest, { "--detach": 0, "--no-deps": 0, "--force-recreate": 0 });
  if (typeof p === "string") return p;
  if (!p.flags.has("--no-deps")) return "compose up needs --no-deps";
  if (!p.flags.has("--detach")) return "compose up needs --detach";
  if (p.positionals.length !== 1) return "compose up names exactly one service";
  const [service] = p.positionals;
  return ctx.services.has(service!) ? null : `compose up service ${service} is not allowed`;
}

function unissued(refs: readonly string[], ctx: PolicyCtx): string | null {
  const bad = refs.find((r) => !ctx.refs.has(r));
  return bad === undefined ? null : `container ${bad} was not issued by the stub`;
}

function checkPs(rest: readonly string[], ctx: PolicyCtx): string | null {
  const p = parse("ps", rest, { "--all": 0, "--no-trunc": 0, "--quiet": 0, "--filter": 1 });
  if (typeof p === "string") return p;
  if (p.positionals.length) return "ps takes no positional argument";
  const filters = p.flags.get("--filter") ?? [];
  if (!filters.includes(`${PROJECT_LABEL}${ctx.project}`)) return `ps needs --filter ${PROJECT_LABEL}${ctx.project}`;
  const known = (f: string) =>
    f === `${PROJECT_LABEL}${ctx.project}` || f === ONEOFF_LABEL || (f.startsWith(SERVICE_LABEL) && (ctx.services.has(f.slice(SERVICE_LABEL.length)) || ctx.liveServices.has(f.slice(SERVICE_LABEL.length))));
  const bad = filters.find((f) => !known(f));
  return bad === undefined ? null : `ps filter ${bad} is not allowed`;
}

function checkUpdate(rest: readonly string[], ctx: PolicyCtx): string | null {
  const p = parse("update", rest, { "--memory": 1, "--memory-swap": 1, "--memory-reservation": 1 });
  if (typeof p === "string") return p;
  for (const [flag, values] of p.flags) if (values.length !== 1 || !DIGITS.test(values[0]!)) return `update ${flag} needs digits`;
  if (p.positionals.length !== 1) return "update takes exactly one container";
  const [ref] = p.positionals;
  const never = unissued([ref!], ctx);
  if (never) return never;
  const service = ctx.refs.get(ref!)!;
  return ctx.liveServices.has(service) ? null : `update of ${service} is not allowed: only live services`;
}

function checkPlain(verb: string, rest: readonly string[], ctx: PolicyCtx): string | null {
  if (verb === "ps") return checkPs(rest, ctx);
  if (verb === "update") return checkUpdate(rest, ctx);
  if (verb === "inspect") {
    const p = parse("inspect", rest, { "--format": 1 });
    if (typeof p === "string") return p;
    return p.positionals.length ? unissued(p.positionals, ctx) : "inspect needs a container";
  }
  if (verb === "stats") {
    const p = parse("stats", rest, { "--no-stream": 0, "--format": 1 });
    if (typeof p === "string") return p;
    if (!p.flags.has("--no-stream")) return "stats needs --no-stream";
    return p.positionals.length === 1 ? unissued(p.positionals, ctx) : "stats takes exactly one container";
  }
  if (verb === "image") {
    const [sub, flag, format, ref = "", ...more] = rest;
    const ok = sub === "inspect" && flag === "--format" && format === "{{.Id}}" && /^hourglass:[0-9a-f]{12}$/.test(ref) && more.length === 0;
    return ok ? null : "docker image is only allowed as: inspect --format {{.Id}} hourglass:<sha12>";
  }
  return `docker ${verb} is not allowed`;
}

/** Null when the call is allowed, else why it is refused. Deny by default; a call that names production is always refused. */
export function checkDocker(argv: readonly string[], ctx: PolicyCtx): string | null {
  const prod = argv.find((t) => PROD.test(t));
  if (prod !== undefined) return `names production: ${prod}`;
  const [verb, ...rest] = argv;
  if (verb === undefined) return "no verb";
  if (verb.startsWith("-")) return `leading flag ${verb}: a global flag can shift the verb`;
  return verb === "compose" ? checkCompose(rest, ctx) : checkPlain(verb, rest, ctx);
}

const VALUE_FLAGS = new Set(["-f", "--file", "-p", "--project-name", "--profile", "--env-file", "--project-directory", "--parallel", "--ansi", "--progress", "--context", "-c", "--config", "-H", "--host", "-l", "--log-level", "--tlscacert", "--tlscert", "--tlskey"]);
const VERB_VALUE_FLAGS = new Set(["-t", "--timeout", "-s", "--signal", "--rmi", "--scale"]);
const WHOLE_PROJECT = new Set(["down", "stop", "restart", "kill", "rm", "pause", "unpause", "start", "up", "create"]);

/** The first non-flag token at or after `from`, skipping flags that take a value. */
function nextWord(argv: readonly string[], from: number): number {
  let i = from;
  while (i < argv.length && argv[i]!.startsWith("-")) i += VALUE_FLAGS.has(argv[i]!) ? 2 : 1;
  return i;
}

/**
 * Tripwire for the standalone deploy, whose docker calls are recorded but not refused: the joined argv of every call
 * that runs a compose verb which acts on the whole project (no service named), however the global flags are placed.
 */
export function mutatesWithoutService(lines: readonly (readonly string[])[]): string[] {
  const out: string[] = [];
  for (const argv of lines) {
    const top = nextWord(argv, 0);
    if (argv[top] !== "compose") continue;
    const v = nextWord(argv, top + 1);
    const verb = argv[v];
    if (verb === undefined || !WHOLE_PROJECT.has(verb)) continue;
    const after = argv.slice(v + 1);
    const named = after.some((t, i) => !t.startsWith("-") && !VERB_VALUE_FLAGS.has(after[i - 1] ?? ""));
    if (!named) out.push(argv.join(" "));
  }
  return out;
}
