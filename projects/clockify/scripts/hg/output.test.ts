import { describe, expect, it } from "vitest";
import { combine, fail, toJson } from "./output";

describe("JSON output", () => {
  it("prints one line with ok and the command", () => {
    const line = toJson({ ok: true, command: "click", url: "http://127.0.0.1:3305/clients" });
    expect(line).not.toContain("\n");
    expect(JSON.parse(line)).toEqual({ ok: true, command: "click", url: "http://127.0.0.1:3305/clients" });
  });

  it("failures carry ok:false and an error", () => {
    expect(JSON.parse(toJson(fail("customer workspace", "timer", { workspace: "Nomad Dev" })))).toEqual({
      ok: false,
      command: "timer",
      error: "customer workspace",
      workspace: "Nomad Dev",
    });
    expect(JSON.parse(toJson(fail("no command")))).toEqual({ ok: false, error: "no command" });
  });

  it("a single step prints itself; a chain prints its steps and is ok only if all are", () => {
    const a = { ok: true as const, command: "click" };
    const b = fail("no visible button named \"Save\"", "click");
    expect(combine([a])).toBe(a);
    expect(combine([a, b])).toEqual({ ok: false, steps: [a, b] });
    expect(combine([a, a])).toEqual({ ok: true, steps: [a, a] });
  });

  it("masks the run's secrets and postgres passwords wherever they appear", () => {
    const line = toJson(fail("login failed: hunter2-secret was wrong; postgres://u:pw123456@h/d", "login"), ["hunter2-secret"]);
    expect(line).not.toContain("hunter2-secret");
    expect(line).not.toContain("pw123456");
    expect(line).toContain("***");
  });
});

describe("redaction keeps the JSON valid", () => {
  it("masks inside string values only, never keys or structure", () => {
    const line = toJson({ ok: true, command: "snapshot", aria: '- textbox "Password": S3cretValue!' }, ["S3cretValue!", "command"]);
    expect(JSON.parse(line)).toEqual({ ok: true, command: "snapshot", aria: '- textbox "Password": ***' });
  });

  it("ignores secrets shorter than 4 characters", () => {
    expect(JSON.parse(toJson({ ok: true, command: "fill", url: "http://x/abc" }, ["ab"]))).toMatchObject({ url: "http://x/abc" });
  });
});

describe("short secrets", () => {
  it("masks a short password value where a snapshot prints it, and nowhere else", () => {
    const aria = '- textbox "PIN": ab\n- link "abc"\n- textbox "Search": ab cd';
    expect(JSON.parse(toJson({ ok: true, command: "snapshot", aria }, ["ab"])).aria).toBe('- textbox "PIN": ***\n- link "abc"\n- textbox "Search": ab cd');
  });
});
