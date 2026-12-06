import { describe, expect, it } from "vitest";
import type { Command } from "./args";
import { CUSTOMER_WORKSPACE_ERROR, UNKNOWN_WORKSPACE_ERROR, customerWorkspace, isAllowedPort, isMutating, portOf, refusal } from "./policy";

describe("port rule", () => {
  it.each([3100, 3200, 3300, 3342, 3399])("allows %i", (port) => expect(isAllowedPort(port)).toBe(true));
  it.each([3000, 3099, 3101, 3199, 3299, 3400, 54323, 80, 443])("refuses %i", (port) => expect(isAllowedPort(port)).toBe(false));

  it("reads the port from a URL, with protocol defaults", () => {
    expect(portOf(new URL("http://127.0.0.1:3305"))).toBe(3305);
    expect(portOf(new URL("http://localhost"))).toBe(80);
    expect(portOf(new URL("https://example.test"))).toBe(443);
  });
});

describe("customerWorkspace", () => {
  it.each([
    ["Brightline Studio", "Brightline"],
    ["Nomad Dev", "Nomad"],
    ["Kestrel Accounting", "Kestrel"],
    ["kestrel accounting (old)", "Kestrel"],
  ])("%s is a customer workspace", (name, customer) => expect(customerWorkspace(name)).toBe(customer));

  it.each(["Power User Sandbox", "Breaker Sandbox", "Newcomer", "Sandbox Alpha", "Sandbox Beta", "Nomadic Tests"])("%s is not", (name) =>
    expect(customerWorkspace(name)).toBeNull(),
  );
});

const mutating: [string, Command][] = [
  ["click a Save button", { name: "click", target: { role: "button", name: "Save" } }],
  ["click an Archive menu item", { name: "click", target: { role: "menuitem", name: "Archive" } }],
  ["click an unknown checkbox", { name: "click", target: { role: "checkbox", name: "Billable" } }],
  ["click an unknown element by label", { name: "click", target: { label: "Remove Ana" } }],
  ["click by text", { name: "click", target: { text: "Delete" } }],
  ["fill and submit", { name: "fill", field: { label: "Client name" }, value: "Acme", submit: true }],
  ["select and submit", { name: "select", field: { label: "Role for Ana" }, option: "admin", submit: true }],
  ["timer start", { name: "timer", action: "start" }],
  ["timer stop", { name: "timer", action: "stop" }],
];

const readOnly: [string, Command][] = [
  ["doctor", { name: "doctor" }],
  ["login", { name: "login", who: { persona: "freelancer" } }],
  ["click a link", { name: "click", target: { role: "link", name: "Clients" } }],
  ["click a tab", { name: "click", target: { role: "tab", name: "Archived" } }],
  ["open the account menu", { name: "click", target: { role: "button", name: "Account menu" } }],
  ["collapse the sidebar", { name: "click", target: { role: "button", name: "Collapse sidebar" } }],
  ["open the account menu by label", { name: "click", target: { label: "Account menu" } }],
  ["log out by text", { name: "click", target: { text: "Log out" } }],
  ["fill without submitting", { name: "fill", field: { label: "Search" }, value: "x", submit: false }],
  ["select without submitting", { name: "select", field: { label: "Time zone" }, option: "Europe/Lisbon", submit: false }],
  ["goto", { name: "goto", path: "/clients" }],
  ["reload", { name: "reload" }],
  ["confirm", { name: "confirm" }],
  ["dismiss", { name: "dismiss" }],
  ["snapshot", { name: "snapshot" }],
  ["screenshot", { name: "screenshot", path: "a.png" }],
  ["timer state", { name: "timer", action: "state" }],
];

describe("isMutating", () => {
  it.each(mutating)("%s is mutating", (_, command) => expect(isMutating(command)).toBe(true));
  it.each(readOnly)("%s is read-only", (_, command) => expect(isMutating(command)).toBe(false));
});

describe("refusal (customer-workspace guard)", () => {
  const app = (workspace: string | null) => ({ workspace, pathname: "/tracker" });

  for (const workspace of ["Brightline Studio", "Nomad Dev", "Kestrel Accounting"]) {
    it.each(mutating)(`refuses "%s" in ${workspace}`, (_, command) => expect(refusal(command, app(workspace))).toBe(CUSTOMER_WORKSPACE_ERROR));
    it.each(readOnly)(`allows "%s" in ${workspace}`, (_, command) => expect(refusal(command, app(workspace))).toBeNull());
  }

  for (const workspace of ["Power User Sandbox", "Breaker Sandbox", "Newcomer", "Sandbox Alpha", "Sandbox Beta"]) {
    it.each(mutating)(`allows "%s" in ${workspace}`, (_, command) => expect(refusal(command, app(workspace))).toBeNull());
  }

  it("allows mutating steps on logged-out pages and /welcome, which have no workspace", () => {
    const submit: Command = { name: "fill", field: { label: "Password" }, value: "x", submit: true };
    for (const pathname of ["/login", "/signup", "/invite/abc123", "/welcome"]) expect(refusal(submit, { workspace: null, pathname })).toBeNull();
  });

  it("refuses mutating steps on an app page whose header has no workspace name", () => {
    expect(refusal({ name: "timer", action: "start" }, app(null))).toBe(UNKNOWN_WORKSPACE_ERROR);
    expect(refusal({ name: "timer", action: "state" }, app(null))).toBeNull();
  });
});
