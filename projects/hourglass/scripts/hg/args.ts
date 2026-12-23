import { parseArgs as parseFlags } from "node:util";
import type { Page } from "@playwright/test";
import { readableFieldsHelp } from "./fields";
import { SMOKE_LOGIN_EMAIL } from "../../src/db/seed/customers";
import { canonicalTarget, isLocalHost, isMutating, isSafePath } from "./policy";

export type Role = Parameters<Page["getByRole"]>[0];

const ROLES = [
  "alert", "alertdialog", "application", "article", "banner", "blockquote", "button", "caption", "cell", "checkbox",
  "code", "columnheader", "combobox", "complementary", "contentinfo", "definition", "deletion", "dialog", "directory",
  "document", "emphasis", "feed", "figure", "form", "generic", "grid", "gridcell", "group", "heading", "img",
  "insertion", "link", "list", "listbox", "listitem", "log", "main", "marquee", "math", "meter", "menu", "menubar",
  "menuitem", "menuitemcheckbox", "menuitemradio", "navigation", "none", "note", "option", "paragraph", "presentation",
  "progressbar", "radio", "radiogroup", "region", "row", "rowgroup", "rowheader", "scrollbar", "search", "searchbox",
  "separator", "slider", "spinbutton", "status", "strong", "subscript", "superscript", "switch", "tab", "table",
  "tablist", "tabpanel", "term", "textbox", "time", "timer", "toolbar", "tooltip", "tree", "treegrid", "treeitem",
] as const satisfies readonly Role[];

export type Field = { role: Role; name: string } | { label: string };
export type ClickTarget = Field | { text: string };

export type Command =
  | { name: "doctor" }
  | { name: "login"; who: { persona: string } | { email: string } }
  | { name: "click"; target: ClickTarget }
  | { name: "fill"; field: Field; value: string; submit: boolean }
  | { name: "select"; field: Field; option: string; submit: boolean }
  | { name: "confirm" | "dismiss" | "reload" }
  | { name: "goto"; path: string }
  | { name: "snapshot"; path?: string }
  | { name: "screenshot"; path: string }
  | { name: "timer"; action: "start"; description?: string }
  | { name: "timer"; action: "stop" | "state" };

export type Invocation = { url: URL; run: string; session: string; steps: Command[] };
export type Parsed = { ok: true; invocation: Invocation } | { ok: false; error: string };

export const DEFAULT_URL = "http://localhost:3100";
export const CHAIN = "--then";

const FLAGS = {
  url: { type: "string" },
  target: { type: "string" },
  run: { type: "string" },
  session: { type: "string" },
  email: { type: "string" },
  role: { type: "string" },
  name: { type: "string" },
  label: { type: "string" },
  value: { type: "string" },
  option: { type: "string" },
  text: { type: "string" },
  submit: { type: "boolean" },
  aria: { type: "boolean" },
  path: { type: "string" },
  description: { type: "string" },
} as const;

type Flag = keyof typeof FLAGS;
type Values = { [K in Flag]?: (typeof FLAGS)[K]["type"] extends "boolean" ? boolean : string };

const GLOBAL = ["url", "target", "run", "session"] as const;
type Globals = { [K in (typeof GLOBAL)[number]]?: string };

function isGlobal(flag: Flag): flag is (typeof GLOBAL)[number] {
  return (GLOBAL as readonly string[]).includes(flag);
}
const ALLOWED: Record<Command["name"], Flag[]> = {
  doctor: [],
  login: ["email"],
  click: ["role", "name", "label", "text"],
  fill: ["role", "name", "label", "value", "submit"],
  select: ["role", "name", "label", "option", "submit"],
  confirm: [],
  dismiss: [],
  reload: [],
  goto: [],
  snapshot: ["aria", "path"],
  screenshot: ["path"],
  timer: ["description"],
};

export const USAGE = [
  "pnpm hg <command> [flags] [--then <command> [flags] ...]",
  "  doctor",
  "  login <persona|email> | login --email <email>   posts the login form over HTTP: the password never enters the page",
  "  goto <path>                 open a path on the target, e.g. goto /clients",
  "  reload",
  "  click (--role <role> --name <name> | --label <label> | --text <text>)",
  "  fill (--role <role> --name <name> | --label <label>) --value <value> [--submit]",
  "  select (--role <role> --name <name> | --label <label>) --option <value or label> [--submit]",
  "  confirm | dismiss            accept or dismiss the browser dialog the previous step opened (chain it: click ... --then confirm)",
  "  snapshot --aria [--path <file>]",
  "  screenshot --path <file> | screenshot <file>",
  "  timer start [--description <d>] | timer stop | timer state",
  "global: --url <url> or --target <url> (default $HG_URL, then $HG_TARGET, then http://localhost:3100). Hosts: localhost,",
  "        127.0.0.1, [::1], hourglass.localhost. Ports: 3000, 3100, 3300-3399 read and write; 3200 (production) read only; others",
  "        refused. Production is http://hourglass.localhost:3200: a localhost or 127.0.0.1 URL on 3200 is opened under that name.",
  "        On 3200 the browser sends only GET/HEAD/OPTIONS plus the login POST (login does create a session row there).",
  "        Every request, redirect hop and WebSocket off the target is blocked and listed in the step's \"blocked\".",
  "        --run <id> (default $HG_RUN, then default): set it to your agent name. login and writes refuse the shared default",
  "        --session <name> (default $HG_SESSION, then default): a second browser session in the same run, for two-tab or two-user tests",
  "Each call opens a fresh page at the last URL with the saved session. Chain steps with --then to keep page state.",
  "Writes: a step is ok only after every POST/PUT/PATCH/DELETE it started on the target has finished and the target has been quiet for 0.5 s",
  "        (10 s deadline). Such steps list them in \"writes\". A write that fails or never finishes, timer start/stop without a write,",
  "        and fill/select --submit or an accepted dialog with no request at all fail the step (a client-only confirm fails closed).",
  "Calls on the same run and session wait for each other (a lock), so they never overwrite each other's session.",
  "Guard: mutating steps (clicks other than links, tabs and shell controls; every fill and select; timer start/stop) are refused with",
  "        error \"customer workspace\" when the workspace name contains Brightline, Nomad or Kestrel as a word, any case.",
  "        Near-names such as \"Nomad Dev 2\" are blocked on purpose. Read-only navigation is always allowed.",
  "Screenshots mask every input, textarea, select, contenteditable and iframe, always (no allowlist).",
  "Values: every input, textarea, select and contenteditable value prints as *** in text output (snapshots, files,",
  "        results), except these fields, matched by exact accessible name and input type (scripts/hg/fields.ts):",
  ...wrap(readableFieldsHelp().join(", "), "        "),
  "        Known secrets (values in the gitignored .env files, PERSONA_PASSWORD) are scrubbed as *** from all output and",
  "        the session files, raw, URL-encoded and HTML-escaped. Cookies and storage state are never printed.",
  "Output: one JSON object on stdout. Exit 0 ok, 1 failed or refused, 2 bad usage.",
].join("\n");

function wrap(text: string, indent: string, width = 118): string[] {
  const lines: string[] = [];
  let line = indent;
  for (const word of text.split(" ")) {
    if (line.length + word.length + 1 > width && line.trim()) {
      lines.push(line.trimEnd());
      line = indent;
    }
    line += `${word} `;
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}

class UsageError extends Error {}

function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

function need(values: Values, flag: "role" | "name" | "label" | "text" | "option" | "path" | "email", command: string): string {
  const v = values[flag];
  if (v === undefined || v === "") throw new UsageError(`${command} needs --${flag}`);
  return v;
}

function role(values: Values, command: string): Role {
  const r = need(values, "role", command);
  if (!isRole(r)) throw new UsageError(`unknown role "${r}" (an ARIA role such as button, link, textbox)`);
  return r;
}

function field(values: Values, command: string): Field {
  if (values.label === undefined) return { role: role(values, command), name: need(values, "name", command) };
  if (values.role !== undefined || values.name !== undefined) throw new UsageError(`${command} takes --label or --role with --name, not both`);
  return { label: need(values, "label", command) };
}

function onePositional(positionals: string[], command: string, max: number) {
  if (positionals.length > max) throw new UsageError(`${command}: unexpected argument "${positionals[max]}"`);
}

/** The deploy smoke's login is not for client agents: its secret sits in the same .env.personas they source. */
function serviceLoginFree(email: string): string {
  if (email.trim().toLowerCase() === SMOKE_LOGIN_EMAIL) throw new UsageError("login refused: that is a service login, not for client agents");
  return email;
}

function toCommand(name: string, positionals: string[], values: Values): Command {
  switch (name) {
    case "doctor":
      onePositional(positionals, name, 0);
      return { name };
    case "login": {
      onePositional(positionals, name, 1);
      const [who] = positionals;
      if (values.email !== undefined && who !== undefined) throw new UsageError("login takes a persona or --email, not both");
      if (values.email !== undefined) return { name, who: { email: serviceLoginFree(need(values, "email", name)) } };
      if (who === undefined) throw new UsageError("login needs a persona (e.g. freelancer) or an email");
      return { name, who: who.includes("@") ? { email: serviceLoginFree(who) } : { persona: who } };
    }
    case "click": {
      onePositional(positionals, name, 0);
      if (values.text !== undefined) {
        if (values.label !== undefined || values.role !== undefined || values.name !== undefined) throw new UsageError("click takes one of --role with --name, --label or --text");
        return { name, target: { text: need(values, "text", name) } };
      }
      return { name, target: field(values, name) };
    }
    case "fill": {
      onePositional(positionals, name, 0);
      const target = field(values, name);
      if (values.value === undefined) throw new UsageError("fill needs --value");
      return { name, field: target, value: values.value, submit: values.submit ?? false };
    }
    case "select": {
      onePositional(positionals, name, 0);
      return { name, field: field(values, name), option: need(values, "option", name), submit: values.submit ?? false };
    }
    case "confirm":
    case "dismiss":
    case "reload":
      onePositional(positionals, name, 0);
      return { name };
    case "goto": {
      onePositional(positionals, name, 1);
      const [path] = positionals;
      if (path === undefined || !isSafePath(path)) throw new UsageError("goto needs a plain path on the target, e.g. /clients (no //, \\, dot-segments or their encodings)");
      return { name, path };
    }
    case "snapshot":
      onePositional(positionals, name, 0);
      return values.path === undefined ? { name } : { name, path: need(values, "path", name) };
    case "screenshot": {
      onePositional(positionals, name, 1);
      const path = positionals[0] ?? need(values, "path", name);
      if (positionals[0] !== undefined && values.path !== undefined) throw new UsageError("screenshot takes one path");
      return { name, path };
    }
    case "timer": {
      onePositional(positionals, name, 1);
      const [action] = positionals;
      if (action === "start") return values.description === undefined ? { name, action } : { name, action, description: values.description };
      if (values.description !== undefined) throw new UsageError("--description only goes with timer start");
      if (action === "stop" || action === "state") return { name, action };
      throw new UsageError("timer needs start, stop or state");
    }
    default:
      throw new UsageError(`unknown command "${name}"`);
  }
}

function isCommandName(name: string): name is Command["name"] {
  return Object.hasOwn(ALLOWED, name);
}

function parseStep(tokens: string[], globals: Globals): Command {
  const [name, ...rest] = tokens;
  if (name === undefined) throw new UsageError(`empty step: nothing between ${CHAIN} separators`);
  if (!isCommandName(name)) throw new UsageError(`unknown command "${name}"`);
  let parsed;
  try {
    parsed = parseFlags({ args: rest, options: FLAGS, allowPositionals: true, strict: true });
  } catch (err) {
    throw new UsageError(`${name}: ${(err as Error).message.split("\n")[0]}`);
  }
  const values = parsed.values as Values;
  for (const flag of Object.keys(values) as Flag[]) {
    if (isGlobal(flag)) {
      const value = values[flag];
      if (globals[flag] !== undefined && globals[flag] !== value) throw new UsageError(`--${flag} given twice with different values`);
      globals[flag] = value;
    } else if (!ALLOWED[name].includes(flag)) {
      throw new UsageError(`${name} does not take --${flag}`);
    }
  }
  return toCommand(name, parsed.positionals, values);
}

function splitChain(argv: string[]): string[][] {
  const steps: string[][] = [[]];
  for (const token of argv) {
    if (token === CHAIN) steps.push([]);
    else steps[steps.length - 1].push(token);
  }
  return steps;
}

function parseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UsageError(`--url "${raw}" is not a URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new UsageError(`--url must be http(s), got ${url.protocol}`);
  if (!isLocalHost(url)) throw new UsageError(`--url host must be localhost, 127.0.0.1, [::1] or hourglass.localhost, got ${url.hostname}`);
  return canonicalTarget(url);
}

export function parseArgs(argv: string[], env: Record<string, string | undefined>): Parsed {
  try {
    if (argv.length === 0) throw new UsageError("no command");
    const globals: Globals = {};
    const steps = splitChain(argv).map((tokens) => parseStep(tokens, globals));
    if (steps.length > 1 && steps.some((s) => s.name === "doctor")) throw new UsageError("doctor runs alone, not in a chain");
    if (steps[0].name === "confirm" || steps[0].name === "dismiss") throw new UsageError(`${steps[0].name} answers a dialog opened by the step before it: chain it, e.g. click ... --then ${steps[0].name}`);
    if (globals.url !== undefined && globals.target !== undefined) throw new UsageError("give --url or --target, not both");
    const url = parseUrl(globals.url ?? globals.target ?? env.HG_URL ?? env.HG_TARGET ?? DEFAULT_URL);
    const run = globals.run ?? env.HG_RUN ?? "default";
    const session = globals.session ?? env.HG_SESSION ?? "default";
    for (const [flag, id] of [["run", run], ["session", session]]) {
      if (!/^[\w-]{1,64}$/.test(id)) throw new UsageError(`--${flag} "${id}" must be letters, digits, dash or underscore`);
    }
    if (run === "default" && steps.some((s) => s.name === "login" || isMutating(s))) {
      throw new UsageError("login and writes need a session of your own: set HG_RUN (or --run) to your agent name");
    }
    return { ok: true, invocation: { url, run, session, steps } };
  } catch (err) {
    if (err instanceof UsageError) return { ok: false, error: err.message };
    throw err;
  }
}
