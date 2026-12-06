import type { ClickTarget, Command, Role } from "./args";

export function portOf(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === "https:" ? 443 : 80;
}

/** Testing (3100), production (3200) and previews (3300–3399). Never development or anything else. */
export function isAllowedPort(port: number): boolean {
  return port === 3100 || port === 3200 || (port >= 3300 && port <= 3399);
}

/** Workspaces that hold customer data (docs/personas.md). Matched by word, case-insensitively, so renames like "Nomad Dev 2" still count. */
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
 * opens or closes UI. Filling or selecting mutates only with --submit. Navigation and reading never mutate.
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
      return command.submit;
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

const NO_WORKSPACE_PATHS = [/^\/login$/, /^\/signup$/, /^\/invite\/[^/]+$/, /^\/welcome$/];

/**
 * Why a step must not run on this page, or null. `workspace` is the name in the page header. Only logged-out pages
 * and /welcome may lack one; anywhere else a missing header refuses mutating steps.
 */
export function refusal(command: Command, page: { workspace: string | null; pathname: string }): string | null {
  if (!isMutating(command)) return null;
  if (page.workspace === null) return NO_WORKSPACE_PATHS.some((re) => re.test(page.pathname)) ? null : UNKNOWN_WORKSPACE_ERROR;
  return customerWorkspace(page.workspace) ? CUSTOMER_WORKSPACE_ERROR : null;
}
