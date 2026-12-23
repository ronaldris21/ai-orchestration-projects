import { describe, expect, it } from "vitest";
import { type Invocation, parseArgs } from "./args";

function ok(argv: string[], env: Record<string, string> = { HG_RUN: "agent-1" }): Invocation {
  const parsed = parseArgs(argv, env);
  if (!parsed.ok) throw new Error(`expected ok, got: ${parsed.error}`);
  return parsed.invocation;
}

function error(argv: string[], env: Record<string, string> = { HG_RUN: "agent-1" }): string {
  const parsed = parseArgs(argv, env);
  if (parsed.ok) throw new Error(`expected an error for ${argv.join(" ")}`);
  return parsed.error;
}

describe("parseArgs: commands", () => {
  it("doctor", () => {
    expect(ok(["doctor"]).steps).toEqual([{ name: "doctor" }]);
  });

  it("login by persona, by positional email, and by --email", () => {
    expect(ok(["login", "freelancer"]).steps).toEqual([{ name: "login", who: { persona: "freelancer" } }]);
    expect(ok(["login", "dev@nomad.test"]).steps).toEqual([{ name: "login", who: { email: "dev@nomad.test" } }]);
    expect(ok(["login", "--email", "a@b.test"]).steps).toEqual([{ name: "login", who: { email: "a@b.test" } }]);
  });

  it("click", () => {
    expect(ok(["click", "--role", "button", "--name", "Save"]).steps).toEqual([{ name: "click", target: { role: "button", name: "Save" } }]);
    expect(ok(["click", "--label", "Account menu"]).steps).toEqual([{ name: "click", target: { label: "Account menu" } }]);
    expect(ok(["click", "--text", "Log out"]).steps).toEqual([{ name: "click", target: { text: "Log out" } }]);
  });

  it("fill by role and name, or by label, with optional --submit", () => {
    expect(ok(["fill", "--role", "textbox", "--name", "Email", "--value", "x"]).steps).toEqual([
      { name: "fill", field: { role: "textbox", name: "Email" }, value: "x", submit: false },
    ]);
    expect(ok(["fill", "--label", "Workspace name", "--value", "Acme", "--submit"]).steps).toEqual([
      { name: "fill", field: { label: "Workspace name" }, value: "Acme", submit: true },
    ]);
  });

  it("fill accepts an empty value (to clear a field)", () => {
    expect(ok(["fill", "--label", "Search", "--value", ""]).steps[0]).toMatchObject({ value: "" });
  });

  it("select by label or role, with optional --submit", () => {
    expect(ok(["select", "--label", "Role for Ana", "--option", "admin", "--submit"]).steps).toEqual([
      { name: "select", field: { label: "Role for Ana" }, option: "admin", submit: true },
    ]);
    expect(ok(["select", "--role", "combobox", "--name", "Time zone", "--option", "Europe/Lisbon"]).steps).toEqual([
      { name: "select", field: { role: "combobox", name: "Time zone" }, option: "Europe/Lisbon", submit: false },
    ]);
  });

  it("goto, reload, and confirm or dismiss after a step", () => {
    expect(ok(["goto", "/clients?archived=1"]).steps).toEqual([{ name: "goto", path: "/clients?archived=1" }]);
    expect(ok(["reload"]).steps).toEqual([{ name: "reload" }]);
    expect(ok(["click", "--label", "Remove Ana", "--then", "confirm"]).steps[1]).toEqual({ name: "confirm" });
    expect(ok(["click", "--label", "Remove Ana", "--then", "dismiss"]).steps[1]).toEqual({ name: "dismiss" });
  });

  it("snapshot with and without --path", () => {
    expect(ok(["snapshot", "--aria"]).steps).toEqual([{ name: "snapshot" }]);
    expect(ok(["snapshot", "--aria", "--path", "out/a.yml"]).steps).toEqual([{ name: "snapshot", path: "out/a.yml" }]);
  });

  it("screenshot by --path or positional path", () => {
    expect(ok(["screenshot", "--path", "a.png"]).steps).toEqual([{ name: "screenshot", path: "a.png" }]);
    expect(ok(["screenshot", "a.png"]).steps).toEqual([{ name: "screenshot", path: "a.png" }]);
  });

  it("timer start (with a description), stop and state", () => {
    expect(ok(["timer", "start"]).steps).toEqual([{ name: "timer", action: "start" }]);
    expect(ok(["timer", "start", "--description", "Bugfix"]).steps).toEqual([{ name: "timer", action: "start", description: "Bugfix" }]);
    expect(ok(["timer", "stop"]).steps).toEqual([{ name: "timer", action: "stop" }]);
    expect(ok(["timer", "state"]).steps).toEqual([{ name: "timer", action: "state" }]);
  });

  it("chains steps with --then, in order", () => {
    const { steps } = ok(["click", "--role", "link", "--name", "Settings", "--then", "click", "--role", "button", "--name", "Edit", "--then", "fill", "--label", "Workspace name", "--value", "X", "--submit"]);
    expect(steps.map((s) => s.name)).toEqual(["click", "click", "fill"]);
  });
});

describe("parseArgs: the production target (CLK-181)", () => {
  it.each(["http://127.0.0.1:3200", "http://localhost:3200", "http://hourglass.localhost:3200"])("--url %s becomes the production name", (url) => {
    expect(ok(["doctor", "--url", url]).url.origin).toBe("http://hourglass.localhost:3200");
  });

  it("leaves another port alone, and refuses another .localhost name", () => {
    expect(ok(["doctor", "--url", "http://127.0.0.1:3100"]).url.origin).toBe("http://127.0.0.1:3100");
    expect(error(["doctor", "--url", "http://evil.localhost:3000"])).toMatch(/host must be/);
  });
});

describe("parseArgs: errors", () => {
  it.each([
    [[], /no command/],
    [["frobnicate"], /unknown command "frobnicate"/],
    [["click", "--role", "buton", "--name", "Save"], /unknown role "buton"/],
    [["click", "--name", "Save"], /click needs --role/],
    [["click", "--role", "button"], /click needs --name/],
    [["fill", "--role", "textbox", "--name", "Email"], /fill needs --value/],
    [["fill", "--label", "Email", "--role", "textbox", "--value", "x"], /--label or --role/],
    [["fill", "--value", "x"], /fill needs --role/],
    [["click", "--text", "x", "--role", "button"], /one of --role with --name, --label or --text/],
    [["click", "--label", "x", "--role", "button"], /--label or --role/],
    [["select", "--label", "Role"], /select needs --option/],
    [["goto"], /goto needs a plain path/],
    [["goto", "http://evil.test/"], /goto needs a plain path/],
    [["goto", "//evil.test/x"], /goto needs a plain path/],
    [["goto", "/\\evil"], /goto needs a plain path/],
    [["goto", "/%5C%5Cevil"], /goto needs a plain path/],
    [["goto", "/.//evil"], /goto needs a plain path/],
    [["login", "breaker", "--url", "https://attacker.test:3200"], /host must be localhost/],
    [["doctor", "--url", "http://192.168.1.10:3100"], /host must be localhost/],
    [["confirm"], /chain it/],
    [["reload", "--name", "x"], /reload does not take --name/],
    [["doctor", "--session", "a.b"], /--session/],
    [["login"], /login needs a persona/],
    [["login", "freelancer", "--email", "a@b.test"], /not both/],
    [["login", "smoke@sandbox.hourglass.test"], /service login/],
    [["login", "--email", "Smoke@Sandbox.Hourglass.Test"], /service login/],
    [["login", "--email", " smoke@sandbox.hourglass.test "], /service login/],
    [["screenshot"], /screenshot needs --path/],
    [["timer"], /timer needs start, stop or state/],
    [["timer", "pause"], /timer needs start, stop or state/],
    [["timer", "stop", "--description", "x"], /only goes with timer start/],
    [["doctor", "--role", "button"], /doctor does not take --role/],
    [["click", "--role", "button", "--name", "x", "--bogus"], /Unknown option '--bogus'/],
    [["doctor", "--then", "timer", "state"], /doctor runs alone/],
    [["timer", "state", "--then"], /empty step/],
    [["doctor", "--url", "localhost:3100"], /must be http/],
    [["doctor", "--url", "nope"], /is not a URL/],
    [["doctor", "--run", "../x"], /--run/],
    [["doctor", "--url", "http://localhost:3100", "--target", "http://localhost:3300"], /--url or --target/],
  ])("%j → %s", (argv, message) => {
    expect(error(argv)).toMatch(message);
  });
});

describe("parseArgs: target and run", () => {
  it("defaults to http://localhost:3100 and run 'default'", () => {
    const inv = ok(["doctor"], {});
    expect(inv.url.origin).toBe("http://localhost:3100");
    expect(inv.run).toBe("default");
  });

  it("takes HG_URL, then HG_TARGET, from the environment", () => {
    expect(ok(["doctor"], { HG_URL: "http://127.0.0.1:3305", HG_TARGET: "http://127.0.0.1:3399" }).url.origin).toBe("http://127.0.0.1:3305");
    expect(ok(["doctor"], { HG_TARGET: "http://127.0.0.1:3399" }).url.origin).toBe("http://127.0.0.1:3399");
  });

  it("--url (or --target) beats the environment and drops any path", () => {
    expect(ok(["doctor", "--url", "http://127.0.0.1:3301/tracker"], { HG_URL: "http://127.0.0.1:3305" }).url.href).toBe("http://127.0.0.1:3301/");
    expect(ok(["doctor", "--target", "http://127.0.0.1:3302"]).url.origin).toBe("http://127.0.0.1:3302");
  });

  it("global flags may appear in any step of a chain", () => {
    const inv = ok(["timer", "state", "--then", "snapshot", "--url", "http://127.0.0.1:3310", "--run", "qa-1"]);
    expect(inv.url.origin).toBe("http://127.0.0.1:3310");
    expect(inv.run).toBe("qa-1");
  });

  it("refuses login and writes on the shared default session, allows reads there", () => {
    for (const argv of [["login", "freelancer"], ["timer", "start"], ["click", "--role", "button", "--name", "Save"], ["goto", "/x", "--then", "fill", "--label", "A", "--value", "b", "--submit"]]) {
      expect(error(argv, {})).toMatch(/session of your own/);
      expect(error(argv, { HG_RUN: "default" })).toMatch(/session of your own/);
      expect(ok(argv, { HG_RUN: "agent-1" }).run).toBe("agent-1");
      expect(error(argv, { HG_SESSION: "b" })).toMatch(/session of your own/);
      expect(ok(argv, { HG_RUN: "agent-1", HG_SESSION: "b" }).session).toBe("b");
    }
    expect(ok(["snapshot", "--aria"], {}).run).toBe("default");
    expect(ok(["goto", "/clients"], {}).run).toBe("default");
  });

  it("takes the run id from HG_RUN", () => {
    expect(ok(["doctor"], { HG_RUN: "client-freelancer" }).run).toBe("client-freelancer");
  });

  it("takes the session from --session, then HG_SESSION, else default", () => {
    expect(ok(["reload"]).session).toBe("default");
    expect(ok(["reload"], { HG_SESSION: "tab2" }).session).toBe("tab2");
    expect(ok(["reload", "--session", "b"], { HG_SESSION: "tab2" }).session).toBe("b");
  });
});
