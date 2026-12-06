import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PERSONAS_DOC, findPassword, parsePersonas, resolvePersona } from "./personas";

const rows = parsePersonas(readFileSync(PERSONAS_DOC, "utf8"));

describe("parsePersonas (docs/personas.md)", () => {
  it("reads every login row with its persona and workspace", () => {
    expect(rows).toContainEqual({ persona: "freelancer", email: "dev@nomad.test", workspace: "Nomad Dev" });
    expect(rows).toContainEqual({ persona: "agency-owner", email: "owner@brightline.test", workspace: "Brightline Studio" });
    expect(rows.map((r) => r.email)).toContain("security-b@sandbox.hourglass.test");
    expect(rows.length).toBeGreaterThanOrEqual(9);
  });

  it("ignores lines that are not login rows", () => {
    expect(parsePersonas("| Persona file | Email |\n|---|---|\nsome text")).toEqual([]);
  });
});

describe("resolvePersona", () => {
  it("resolves a persona name or an email local part", () => {
    expect(resolvePersona(rows, "freelancer")).toEqual({ ok: true, email: "dev@nomad.test" });
    expect(resolvePersona(rows, "Breaker")).toEqual({ ok: true, email: "breaker@sandbox.hourglass.test" });
    expect(resolvePersona(rows, "security-a")).toEqual({ ok: true, email: "security-a@sandbox.hourglass.test" });
  });

  it("refuses an ambiguous persona and lists the choices", () => {
    const r = resolvePersona(rows, "security");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/ambiguous.*security-a@.*security-b@/);
  });

  it("refuses an unknown persona and lists the known ones", () => {
    const r = resolvePersona(rows, "ghost");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/unknown persona "ghost".*freelancer/);
  });
});

describe("findPassword", () => {
  const dir = mkdtempSync(join(tmpdir(), "hg-personas-"));
  const file = join(dir, ".env.personas");

  it("prefers the shell, then .env.personas, else null", () => {
    expect(findPassword({ PERSONA_PASSWORD: "from-shell" }, join(dir, "missing"))).toEqual({ value: "from-shell", source: "env" });
    expect(findPassword({}, join(dir, "missing"))).toBeNull();
    writeFileSync(file, "PERSONA_PASSWORD=from-file\n");
    expect(findPassword({}, file)).toEqual({ value: "from-file", source: ".env.personas" });
    writeFileSync(file, "OTHER=1\n");
    expect(findPassword({}, file)).toBeNull();
  });
});
