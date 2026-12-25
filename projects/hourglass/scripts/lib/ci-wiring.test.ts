// pipeline.ts runs its handler at module level (and calls process.exit), so it cannot be imported: the contract that
// `pnpm pipeline ci` takes a machine-wide slot is checked on its source.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(join(import.meta.dirname, "..", "pipeline.ts"), "utf8");
const count = (pattern: RegExp) => [...source.matchAll(pattern)].length;

function bodyOf(name: string): string {
  const start = source.indexOf(`function ${name}(`);
  expect(start, `function ${name} exists`).toBeGreaterThan(-1);
  const next = source.slice(start + 1).search(/\n(?:async )?function |\nconst \w+ = \(\)/);
  return source.slice(start, next === -1 ? undefined : start + 1 + next);
}

describe("pnpm pipeline ci takes a CI slot", () => {
  it("the ci handler is the slot-wrapped run", () => {
    expect(source).toContain("const ci = () => withCiSlot(ciRun);");
    expect(source).toMatch(/import \{[^}]*\bwithCiSlot\b[^}]*\} from "\.\/lib\/ci-slots";/);
    expect(source).toMatch(/handlers[^{]*\{[\s\S]*?\n  ci,\n/);
  });

  it("ciRun is named exactly twice (its definition and the wrapper), so no handler can call it around the slot", () => {
    expect(count(/\bciRun\b/g)).toBe(2);
  });

  it("runCi( is called only from ciRun", () => {
    expect(count(/\brunCi\(/g)).toBe(2);
    expect(bodyOf("ciRun")).toMatch(/\brunCi\(/);
  });
});

describe("pnpm pipeline ci type-checks as a fresh checkout does (CLK-429)", () => {
  it("runCi clears the generated types before the first stage", () => {
    const body = bodyOf("runCi");
    const clear = body.indexOf("clearGeneratedTypes(PROJECT_ROOT);");
    expect(clear, "runCi calls clearGeneratedTypes").toBeGreaterThan(-1);
    expect(clear).toBeLessThan(body.indexOf("stagesFor("));
  });
});

describe("an interrupted run records nothing", () => {
  it("ciRun skips the CI record once the cleanups have started", () => {
    const body = bodyOf("ciRun");
    const guard = body.indexOf("isShuttingDown()");
    expect(guard, "ciRun asks isShuttingDown()").toBeGreaterThan(-1);
    expect(guard).toBeLessThan(body.indexOf("writeRecord("));
    expect(source).toMatch(/import \{[^}]*\bisShuttingDown\b[^}]*\} from "\.\/lib\/cleanup";/);
  });
});

describe("stage children run as process groups that the run's cleanup kills", () => {
  it("runCaptured spawns detached and registers the group kill", () => {
    const body = bodyOf("runCaptured");
    expect(body).toMatch(/spawn\([^)]*\{[^}]*detached: true/);
    expect(body).toContain("killGroupOnCleanup(child)");
  });
});

describe("the load gate's CI rule sees a running pipeline by its stage child", () => {
  it("ci starts each stage as `pnpm run <stage>`", () => {
    expect(bodyOf("runCi")).toContain('runCaptured("pnpm", ["run", stage]');
  });

  it("a deploy that runs its own test stage starts it the same way", () => {
    const gate = readFileSync(join(import.meta.dirname, "deploy-tests-gate.ts"), "utf8");
    expect(gate).toContain('runLogged("pnpm", ["run", DEPLOY_STAGE]');
  });
});
