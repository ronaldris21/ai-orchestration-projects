import { describe, expect, it } from "vitest";
import type { Command } from "./args";
import {
  CUSTOMER_WORKSPACE_ERROR,
  READ_ONLY_TARGET_ERROR,
  UNKNOWN_WORKSPACE_ERROR,
  type PageFacts,
  customerWorkspace,
  isMutating,
  isSafePath,
  onTarget,
  portOf,
  canonicalTarget,
  refusal,
  requestAllowed,
  sameOrigin,
  targetAccess,
} from "./policy";

describe("canonicalTarget (CLK-181)", () => {
  it.each(["http://127.0.0.1:3200", "http://localhost:3200", "http://[::1]:3200/tracker", "http://hourglass.localhost:3200"])("%s is production, opened under its name", (url) => {
    expect(canonicalTarget(new URL(url)).origin).toBe("http://hourglass.localhost:3200");
  });

  it.each(["http://127.0.0.1:3100", "http://localhost:3000", "http://127.0.0.1:3342"])("%s is unchanged", (url) => {
    expect(canonicalTarget(new URL(url)).origin).toBe(new URL(url).origin);
  });
});

describe("target rule", () => {
  it.each(["http://localhost:3000", "http://localhost:3100", "http://127.0.0.1:3300", "http://127.0.0.1:3342", "http://[::1]:3399"])("%s is read and write", (url) =>
    expect(targetAccess(new URL(url))).toBe("write"),
  );
  it.each(["http://localhost:3200", "http://127.0.0.1:3200", "http://hourglass.localhost:3200"])("%s (production) is read only", (url) => expect(targetAccess(new URL(url))).toBe("read"));
  it.each([
    "http://localhost:3099",
    "http://localhost:3101",
    "http://localhost:3299",
    "http://localhost:3400",
    "http://localhost:54323",
    "http://localhost",
    "https://attacker.test:3200",
    "http://10.0.0.5:3100",
    "http://localhost.attacker.test:3100",
    "http://127.0.0.2:3100",
    "http://evil.localhost:3000",
    "http://evil.hourglass.localhost:3200",
    "http://hourglass.localhost.evil.test:3200",
  ])("%s is refused", (url) => expect(targetAccess(new URL(url))).toBe("none"));

  it("reads the port from a URL, with protocol defaults", () => {
    expect(portOf(new URL("http://127.0.0.1:3305"))).toBe(3305);
    expect(portOf(new URL("http://localhost"))).toBe(80);
    expect(portOf(new URL("https://example.test"))).toBe(443);
  });
});

describe("isSafePath (goto)", () => {
  it.each(["/", "/clients", "/clients?archived=1", "/invite/abc-123_X", "/login?next=%2Ftracker", "/reports#week"])("allows %s", (p) =>
    expect(isSafePath(p)).toBe(true),
  );
  it.each([
    "/\\evil",
    "/\\\\evil",
    "//evil",
    "/%5C%5Cevil",
    "/%5cevil",
    "/%2F%2Fevil",
    "/%252F%252Fevil",
    "/.//evil",
    "/./clients",
    "/../x",
    "/clients/..",
    "/%2e%2e/x",
    "/%2E/x",
    "clients",
    "http://evil.test/",
    "/%zz",
    "/\t/127.0.0.1:5555/x",
    "/\n/evil",
    "/x\u0000y",
    "/%09/127.0.0.1:5555/x",
  ])("refuses %j", (p) => expect(isSafePath(p)).toBe(false));

  it("whatever it allows resolves on the target's origin", () => {
    const target = new URL("http://127.0.0.1:3305");
    for (const p of ["/", "/clients", "/login?next=%2Ftracker"]) expect(new URL(p, target).origin).toBe(target.origin);
  });
});

describe("sameOrigin", () => {
  const target = new URL("http://127.0.0.1:3305");
  it("accepts paths and full URLs on the target", () => {
    expect(sameOrigin("/clients", target)).toBe(true);
    expect(sameOrigin("http://127.0.0.1:3305/x", target)).toBe(true);
  });
  it.each(["/\\127.0.0.1:3999/", "//evil.test/", "http://127.0.0.1:3999/", "https://127.0.0.1:3305/", "http://localhost:3305/"])("refuses %s", (href) =>
    expect(sameOrigin(href, target)).toBe(false),
  );
});

describe("onTarget and requestAllowed (every request, redirect hop and WebSocket)", () => {
  const preview = new URL("http://127.0.0.1:3305");
  const prod = new URL("http://localhost:3200");

  it("counts ws: as http: on the same host and port", () => {
    expect(onTarget("ws://127.0.0.1:3305/_next/webpack-hmr", preview)).toBe(true);
    expect(onTarget("wss://127.0.0.1:3305/x", preview)).toBe(false);
    expect(onTarget("ws://127.0.0.1:5555/x", preview)).toBe(false);
    expect(onTarget("http://localhost:3305/x", preview)).toBe(false);
  });

  it("on a writable target allows any method on the target and nothing elsewhere", () => {
    expect(requestAllowed({ url: "http://127.0.0.1:3305/clients", method: "POST" }, preview, "write")).toBe(true);
    for (const url of ["http://127.0.0.1:5555/post-via-307", "http://localhost:3200/tracker", "http://example.invalid/x", "http://127.0.0.1:3305.evil.test/"]) {
      expect(requestAllowed({ url, method: "GET" }, preview, "write")).toBe(false);
    }
  });

  it("on production sends only safe methods, plus the login POST", () => {
    for (const method of ["GET", "HEAD", "OPTIONS", "get"]) expect(requestAllowed({ url: "http://localhost:3200/tracker", method }, prod, "read")).toBe(true);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect(requestAllowed({ url: "http://localhost:3200/tracker", method }, prod, "read")).toBe(false);
    expect(requestAllowed({ url: "http://localhost:3200/login", method: "POST" }, prod, "read")).toBe(true);
    expect(requestAllowed({ url: "http://localhost:3200/login/x", method: "POST" }, prod, "read")).toBe(false);
  });

  it("a redirect from a preview to production is off target, so even a GET is blocked", () => {
    expect(requestAllowed({ url: "http://localhost:3200/tracker", method: "GET" }, preview, "write")).toBe(false);
  });

  it("allows nothing on a refused target", () => {
    expect(requestAllowed({ url: "http://127.0.0.1:5555/", method: "GET" }, new URL("http://127.0.0.1:5555"), "none")).toBe(false);
  });
});

describe("customerWorkspace", () => {
  it.each([
    ["Brightline Studio", "Brightline"],
    ["Nomad Dev", "Nomad"],
    ["Kestrel Accounting", "Kestrel"],
    ["kestrel accounting (old)", "Kestrel"],
  ])("%s is a customer workspace", (name, customer) => expect(customerWorkspace(name)).toBe(customer));

  it("blocks near-names on purpose (word match)", () => {
    expect(customerWorkspace("Nomad Dev 2")).toBe("Nomad");
    expect(customerWorkspace("Kestrel Twin")).toBe("Kestrel");
    expect(customerWorkspace("nomad-dev")).toBe("Nomad");
  });

  it.each(["Power User Sandbox", "Breaker Sandbox", "Newcomer", "Sandbox Alpha", "Sandbox Beta", "Nomadic Tests", "Studio Twin", "Freelance Twin", "Accounting Twin"])("%s is not", (name) =>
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
  ["fill without submitting (the timer bar autosaves)", { name: "fill", field: { label: "Description" }, value: "x", submit: false }],
  ["select without submitting", { name: "select", field: { label: "Time zone" }, option: "Europe/Lisbon", submit: false }],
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
  const app = (workspace: string | null): PageFacts => ({ access: "write", workspace, pathname: "/tracker", heading: null });

  for (const workspace of ["Brightline Studio", "Nomad Dev", "Kestrel Accounting"]) {
    it.each(mutating)(`refuses "%s" in ${workspace}`, (_, command) => expect(refusal(command, app(workspace))).toBe(CUSTOMER_WORKSPACE_ERROR));
    it.each(readOnly)(`allows "%s" in ${workspace}`, (_, command) => expect(refusal(command, app(workspace))).toBeNull());
  }

  for (const workspace of ["Power User Sandbox", "Breaker Sandbox", "Newcomer", "Sandbox Alpha", "Sandbox Beta"]) {
    it.each(mutating)(`allows "%s" in ${workspace}`, (_, command) => expect(refusal(command, app(workspace))).toBeNull());
  }

  it("allows mutating steps on logged-out pages and /welcome, which have no workspace", () => {
    const submit: Command = { name: "fill", field: { label: "Password" }, value: "x", submit: true };
    for (const pathname of ["/login", "/signup", "/invite/abc123", "/welcome"]) {
      expect(refusal(submit, { access: "write", workspace: null, pathname, heading: "Log in" })).toBeNull();
    }
  });

  it("refuses on a page without a header whose heading names a customer workspace (an invite)", () => {
    const accept: Command = { name: "click", target: { role: "button", name: "Accept invite" } };
    const invite = (heading: string): PageFacts => ({ access: "write", workspace: null, pathname: "/invite/abc123", heading });
    expect(refusal(accept, invite("Join Brightline Studio"))).toBe(CUSTOMER_WORKSPACE_ERROR);
    expect(refusal(accept, invite("Join Breaker Sandbox"))).toBeNull();
  });

  it("refuses every mutating step on a read-only target (production), whatever the workspace", () => {
    const prod = (workspace: string): PageFacts => ({ access: "read", workspace, pathname: "/tracker", heading: null });
    for (const [, command] of mutating) expect(refusal(command, prod("Breaker Sandbox"))).toBe(READ_ONLY_TARGET_ERROR);
    for (const [, command] of readOnly) expect(refusal(command, prod("Nomad Dev"))).toBeNull();
  });

  // CLK-415: `/` has no header with a workspace either, but nothing on the landing page needs a write, so it stays refused.
  it("refuses mutating steps on `/`, the public landing page", () => {
    const landing: PageFacts = { access: "write", workspace: null, pathname: "/", heading: "Know where your time went" };
    for (const [, command] of mutating) expect(refusal(command, landing)).toBe(UNKNOWN_WORKSPACE_ERROR);
    for (const [, command] of readOnly) expect(refusal(command, landing)).toBeNull();
  });

  it("refuses mutating steps on an app page whose header has no workspace name", () => {
    expect(refusal({ name: "timer", action: "start" }, app(null))).toBe(UNKNOWN_WORKSPACE_ERROR);
    expect(refusal({ name: "timer", action: "state" }, app(null))).toBeNull();
  });
});
