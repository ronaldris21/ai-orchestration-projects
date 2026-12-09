import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generatePersonaPassword, initPersonasFile, readPersonaPassword, readPersonaSecret } from "./personas";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "personas-"));
  file = join(dir, ".env.personas");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("generatePersonaPassword", () => {
  it("is 24 URL-safe characters and different every time", () => {
    const seen = new Set(Array.from({ length: 20 }, () => generatePersonaPassword()));
    expect(seen.size).toBe(20);
    for (const p of seen) expect(p).toMatch(/^[A-Za-z0-9]{24}$/);
  });
});

describe("initPersonasFile", () => {
  it("creates the file with mode 600 and a 24-character value for each key", () => {
    expect(initPersonasFile(file)).toEqual({ created: ["PERSONA_PASSWORD", "SMOKE_PASSWORD"], kept: [] });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, "utf8")).toMatch(/^PERSONA_PASSWORD=[A-Za-z0-9]{24}\nSMOKE_PASSWORD=[A-Za-z0-9]{24}\n$/);
  });

  it("keeps an existing PERSONA_PASSWORD (seeded logins must keep working) and adds SMOKE_PASSWORD", () => {
    writeFileSync(file, "PERSONA_PASSWORD=existing-value-123456789\n", { mode: 0o644 });
    expect(initPersonasFile(file)).toEqual({ created: ["SMOKE_PASSWORD"], kept: ["PERSONA_PASSWORD"] });
    expect(readFileSync(file, "utf8")).toMatch(/^PERSONA_PASSWORD=existing-value-123456789\nSMOKE_PASSWORD=[A-Za-z0-9]{24}\n$/);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("changes nothing when both keys exist", () => {
    const text = "PERSONA_PASSWORD=existing-value-123456789\nSMOKE_PASSWORD=smoke-value-123456789\n";
    writeFileSync(file, text);
    expect(initPersonasFile(file)).toEqual({ created: [], kept: ["PERSONA_PASSWORD", "SMOKE_PASSWORD"] });
    expect(readFileSync(file, "utf8")).toBe(text);
  });

  it("adds both keys to a file that has other lines", () => {
    writeFileSync(file, "OTHER=1");
    initPersonasFile(file);
    expect(readFileSync(file, "utf8")).toMatch(/^OTHER=1\nPERSONA_PASSWORD=[A-Za-z0-9]{24}\nSMOKE_PASSWORD=[A-Za-z0-9]{24}\n$/);
  });

  it("never prints either value", () => {
    writeFileSync(file, "PERSONA_PASSWORD=existing-value-123456789\n");
    expect(JSON.stringify(initPersonasFile(file))).not.toMatch(/existing-value|[A-Za-z0-9]{24}/);
  });
});

describe("readPersonaSecret", () => {
  it("reads each key from the file, and the key's own environment value first", () => {
    writeFileSync(file, "PERSONA_PASSWORD=persona-file-1\nSMOKE_PASSWORD=smoke-file-123\n");
    expect(readPersonaSecret("SMOKE_PASSWORD", { file, env: {} })).toBe("smoke-file-123");
    expect(readPersonaSecret("PERSONA_PASSWORD", { file, env: {} })).toBe("persona-file-1");
    expect(readPersonaSecret("SMOKE_PASSWORD", { file, env: { SMOKE_PASSWORD: "smoke-env-1234" } })).toBe("smoke-env-1234");
    expect(readPersonaSecret("PERSONA_PASSWORD", { file, env: { SMOKE_PASSWORD: "smoke-env-1234" } })).toBe("persona-file-1");
  });

  it("names the missing key and points at pnpm personas:init", () => {
    writeFileSync(file, "PERSONA_PASSWORD=persona-file-1\n");
    expect(() => readPersonaSecret("SMOKE_PASSWORD", { file, env: {} })).toThrow(/SMOKE_PASSWORD.*pnpm personas:init/);
  });
});

describe("readPersonaPassword", () => {
  it("reads the file", () => {
    writeFileSync(file, "PERSONA_PASSWORD=abc12345\n");
    expect(readPersonaPassword({ file, env: {} })).toBe("abc12345");
  });

  it("prefers PERSONA_PASSWORD already in the environment (a sourced .env.personas)", () => {
    writeFileSync(file, "PERSONA_PASSWORD=from-file-1\n");
    expect(readPersonaPassword({ file, env: { PERSONA_PASSWORD: "from-env-12" } })).toBe("from-env-12");
  });

  it("points at pnpm personas:init when the file is missing, without a path to a secret", () => {
    expect(() => readPersonaPassword({ file, env: {} })).toThrow(/pnpm personas:init/);
  });

  it("fails clearly when the file has no PERSONA_PASSWORD or a too short one", () => {
    writeFileSync(file, "OTHER=1\n");
    expect(() => readPersonaPassword({ file, env: {} })).toThrow(/PERSONA_PASSWORD/);
    writeFileSync(file, "PERSONA_PASSWORD=short\n");
    expect(() => readPersonaPassword({ file, env: {} })).toThrow(/at least 8/);
  });

  it("never includes the password in an error", () => {
    writeFileSync(file, "PERSONA_PASSWORD=short\n");
    expect(() => readPersonaPassword({ file, env: {} })).toThrow();
    const message = (() => {
      try {
        readPersonaPassword({ file, env: {} });
      } catch (e) {
        return String(e);
      }
      return "";
    })();
    expect(message).toMatch(/at least 8/);
    expect(message).not.toContain("short");
  });
});
