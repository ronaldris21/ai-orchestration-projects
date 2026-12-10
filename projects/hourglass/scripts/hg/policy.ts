import { APP_URLS, NAMED_APP_HOSTNAMES } from "../lib/app-urls";
import type { ClickTarget, Command, Role } from "./args";

export function portOf(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === "https:" ? 443 : 80;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** This machine: a loopback literal, or the exact name an environment is configured under (APP_URLS). Any other `*.localhost` is refused. */
export function isLocalHost(url: URL): boolean {
  return LOCAL_HOSTS.has(url.hostname) || NAMED_APP_HOSTNAMES.has(url.hostname);
}

/**
 * The URL an environment is opened under. A loopback literal on the port of a named environment (production, 3200) is that
 * environment's name: the server answers only under its configured host, and a browser keeps its cookie by host name.
 */
export function canonicalTarget(url: URL): URL {
  for (const configured of Object.values(APP_URLS).map((u) => new URL(u))) {
    if (NAMED_APP_HOSTNAMES.has(configured.hostname) && portOf(url) === portOf(configured) && isLocalHost(url)) return new URL(configured.origin);
  }
  return new URL(url.origin);
}

/**
 * What hg may do on a target: write on development (3000), testing (3100) and previews (3300–3399), only read on
 * production (3200), nothing anywhere else. Only this machine counts.
 */
export type Access = "write" | "read" | "none";

export function targetAccess(url: URL): Access {
  if (!isLocalHost(url)) return "none";
  const port = portOf(url);
  if (port === 3000 || port === 3100 || (port >= 3300 && port <= 3399)) return "write";
  return port === 3200 ? "read" : "none";
}

/**
 * A path that can only resolve on the target: it starts with one `/`, and neither it nor its percent-decoded form
 * holds a control character (the URL parser strips tabs and newlines), a backslash, a `//` or a dot-segment (the same idea as safeNext in src/server/request.ts, made stricter).
 */
export function isSafePath(path: string): boolean {
  if (!path.startsWith("/")) return false;
  let decoded = path;
  for (let i = 0; i < 3; i++) {
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      return false;
    }
  }
  return [path, decoded].every((p) => !/[\u0000-\u001f\u007f\\]/.test(p) && !p.includes("//") && !/(^|\/)\.{1,2}(\/|$|\?|#)/.test(p));
}

export function sameOrigin(href: string, target: URL): boolean {
  try {
    return new URL(href, target).origin === target.origin;
  } catch {
    return false;
  }
}

const WS_SCHEME: Record<string, string> = { "ws:": "http:", "wss:": "https:" };

/** Same scheme, host and port as the target, counting ws: as http: and wss: as https:. */
export function onTarget(href: string, target: URL): boolean {
  let url: URL;
  try {
    url = new URL(href, target);
  } catch {
    return false;
  }
  const scheme = WS_SCHEME[url.protocol] ?? url.protocol;
  return scheme === target.protocol && url.host === target.host;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Whether the browser may send this request at all. Everything off the target is blocked. On a read-only target
 * (production) only safe methods go out, plus the login form's POST to /login: server actions are POSTs, and a POST
 * cannot be told apart from a write.
 */
export function requestAllowed(request: { url: string; method: string }, target: URL, access: Access): boolean {
  if (access === "none" || !onTarget(request.url, target)) return false;
  if (access === "write" || SAFE_METHODS.has(request.method.toUpperCase())) return true;
  return request.method.toUpperCase() === "POST" && new URL(request.url, target).pathname === "/login";
}

/**
 * Workspaces that hold customer data (docs/personas.md). Matched by word, case-insensitively, anywhere in the name:
 * "Nomad Dev 2" is blocked on purpose (orchestrator decision: blocking a near-name is the safe failure). The twin
 * sandboxes (Studio Twin, Freelance Twin, Accounting Twin) contain none of these words.
 */
export const CUSTOMER_WORKSPACES = ["Brightline", "Nomad", "Kestrel"] as const;

export function customerWorkspace(workspaceName: string): (typeof CUSTOMER_WORKSPACES)[number] | null {
  return CUSTOMER_WORKSPACES.find((c) => new RegExp(`\\b${c}\\b`, "i").test(workspaceName)) ?? null;
}

const READ_ONLY_CLICK_ROLES: ReadonlySet<Role> = new Set(["link", "tab"]);
const SHELL_CONTROLS = new Set(["account menu", "open menu", "collapse sidebar", "expand sidebar", "help", "notifications", "close", "log out"]);

function clickName(target: ClickTarget): string {
  if ("text" in target) return target.text;
  return "label" in target ? target.label : target.name;
}

/**
 * Conservative: a click counts as mutating unless it targets a link or tab by role, or a shell control that only
 * opens or closes UI. Every fill and select counts, with or without --submit: the timer bar's Description autosaves on
 * change and on blur. Navigation and reading never mutate.
 */
export function isMutating(command: Command): boolean {
  switch (command.name) {
    case "click": {
      const { target } = command;
      if ("role" in target && READ_ONLY_CLICK_ROLES.has(target.role)) return false;
      return !SHELL_CONTROLS.has(clickName(target).trim().toLowerCase());
    }
    case "fill":
    case "select":
      return true;
    case "timer":
      return command.action !== "state";
    case "doctor":
    case "login":
    case "goto":
    case "reload":
    case "confirm":
    case "dismiss":
    case "snapshot":
    case "screenshot":
      return false;
  }
}

export const CUSTOMER_WORKSPACE_ERROR = "customer workspace";
export const UNKNOWN_WORKSPACE_ERROR = "workspace unknown: no workspace name in the page header";
export const READ_ONLY_TARGET_ERROR = "production (:3200) is read-only for hg";

const NO_WORKSPACE_PATHS = [/^\/login$/, /^\/signup$/, /^\/invite\/[^/]+$/, /^\/welcome$/];

export type PageFacts = { access: Access; workspace: string | null; pathname: string; heading: string | null };

/**
 * Why a step must not run on this page, or null. `workspace` is the name in the page header. Only logged-out pages
 * and /welcome may lack one; anywhere else a missing header refuses mutating steps. On a page without a header, a
 * heading that names a customer workspace ("Join Brightline Studio" on an invite) still refuses.
 */
export function refusal(command: Command, page: PageFacts): string | null {
  if (!isMutating(command)) return null;
  if (page.access !== "write") return READ_ONLY_TARGET_ERROR;
  if (page.workspace === null) {
    if (!NO_WORKSPACE_PATHS.some((re) => re.test(page.pathname))) return UNKNOWN_WORKSPACE_ERROR;
    return page.heading !== null && customerWorkspace(page.heading) ? CUSTOMER_WORKSPACE_ERROR : null;
  }
  return customerWorkspace(page.workspace) ? CUSTOMER_WORKSPACE_ERROR : null;
}
