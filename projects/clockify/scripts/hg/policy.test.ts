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
  ["click a Save button", { name: "click", role: "button", text: "Save" }],
  ["click an Archive menu item", { name: "click", role: "menuitem", text: "Archive" }],
  ["click an unknown checkbox", { name: "click", role: "checkbox", text: "Billable" }],
  ["fill and submit", { name: "fill", field: { label: "Client name" }, value: "Acme", submit: true }],
  ["timer start", { name: "timer", action: "start" }],
  ["timer stop", { name: "timer", action: "stop" }],
];

const readOnly: [string, Command][] = [
  ["doctor", { name: "doctor" }],
  ["login", { name: "login", who: { persona: "freelancer" } }],
  ["click a link", { name: "click", role: "link", text: "Clients" }],
  ["click a tab", { name: "click", role: "tab", text: "Archived" }],
  ["open the account menu", { name: "click", role: "button", text: "Account menu" }],
  ["collapse the sidebar", { name: "click", role: "button", text: "Collapse sidebar" }],
  ["fill without submitting", { name: "fill", field: { label: "Search" }, value: "x", submit: false }],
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
