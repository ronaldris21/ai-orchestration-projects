import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generatePersonaPassword, initPersonasFile, readPersonaPassword } from "./personas";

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
  it("creates the file with mode 600 and a 24-character PERSONA_PASSWORD", () => {
    expect(initPersonasFile(file)).toBe("created");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, "utf8")).toMatch(/^PERSONA_PASSWORD=[A-Za-z0-9]{24}\n$/);
  });

  it("keeps an existing password: logins that already exist must keep working", () => {
    writeFileSync(file, "PERSONA_PASSWORD=existing-value-123456789\n", { mode: 0o644 });
    expect(initPersonasFile(file)).toBe("kept");
    expect(readFileSync(file, "utf8")).toBe("PERSONA_PASSWORD=existing-value-123456789\n");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("adds the password to a file that has other lines but no PERSONA_PASSWORD", () => {
    writeFileSync(file, "OTHER=1\n");
    expect(initPersonasFile(file)).toBe("created");
    expect(readFileSync(file, "utf8")).toMatch(/^OTHER=1\nPERSONA_PASSWORD=[A-Za-z0-9]{24}\n$/);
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
