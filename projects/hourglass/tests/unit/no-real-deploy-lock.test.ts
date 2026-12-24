// Enforces class `ci-shares-deploy-lock`: tests and CI stages must never take the real `deploy` lock, or any other fixed
// lock name, or a parallel `pnpm pipeline ci` waits on or fails because someone else's run holds it. Tests lock a
// per-run name such as `deploy-test-<pid>-<hex>` (a variable or a template with `${...}`, never a plain literal);
// only scripts/lib/deploy/pipeline.ts acquires DEPLOY_LOCK. Non-test code under scripts/ and src/ may lock a fixed
// literal only from ALLOWED_LITERALS, and never "deploy" (CLK-92).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const SELF = "tests/unit/no-real-deploy-lock.test.ts";
const PRODUCTION_ACQUIRER = "scripts/lib/deploy/pipeline.ts";
const DEFINITION = "scripts/lib/lock.ts";

const FIXED_NAME = /\b(?:acquireLock|withLock|withLockRetry)\(\s*(["'`])(?<name>(?:(?!\1)[^$])*)\1/g;
const SOURCE_EXT = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const ALLOWED_LITERALS: Record<string, string[]> = {
  "scripts/lib/cd/run.ts": ["cd"],
  "scripts/pipeline.ts": ["testing-db-sweep"],
  "scripts/lib/nightly.ts": ["nightly"], // CLK-246: one nightly at a time, never the deploy lock
};
const CONSTANT = /\bDEPLOY_LOCK\b/g;
const TEST_SEAM = /\bacquireLockForTest\b/g;
const SETTLE_VALUE = /\bsettleMs\s*:\s*([^,};)\n]+)/g;
const SETTLE_SHORTHAND = /(?<![.\w])settleMs\b(?!\s*:)(?=\s*[,}])/g;
const SETTLE_ALLOWED = new Set(["DEPLOY_SETTLE_MS", "plan.settleMs", "number"]);
const DEPLOY_LOCK_CALL = /\bacquireLock\(\s*DEPLOY_LOCK\s*([^)]*)\)/g;

const seamUsers = (file: string, source: string): string[] => (file === DEFINITION || file.endsWith(".test.ts") ? [] : [...source.matchAll(TEST_SEAM)].map(() => file));

const settleViolations = (file: string, source: string): string[] =>
  file.endsWith(".test.ts")
    ? []
    : [
        ...[...source.matchAll(SETTLE_VALUE)].filter((m) => !SETTLE_ALLOWED.has((m[1] ?? "").trim())).map((m) => `${file}: settleMs: ${(m[1] ?? "").trim()}`),
        ...[...source.matchAll(SETTLE_SHORTHAND)].map(() => `${file}: settleMs shorthand`),
      ];

const deployLockCallViolations = (source: string): string[] =>
  [...source.matchAll(DEPLOY_LOCK_CALL)].filter((m) => (m[1] ?? "").trim() !== "").map((m) => m[0].replace(/\s+/g, " "));

type Violation = { file: string; line: number; text: string };

function violations(file: string, source: string): Violation[] {
  return [...source.matchAll(FIXED_NAME), ...source.matchAll(CONSTANT)].map((m) => ({
    file,
    line: source.slice(0, m.index).split("\n").length,
    text: m[0].replace(/\s+/g, " "),
  }));
}

function sourceViolations(file: string, source: string): Violation[] {
  return [...source.matchAll(FIXED_NAME)]
    .filter((m) => m.groups?.name === "deploy" || !ALLOWED_LITERALS[file]?.includes(m.groups?.name ?? ""))
    .map((m) => ({ file, line: source.slice(0, m.index).split("\n").length, text: m[0].replace(/\s+/g, " ") }));
}

function tsFiles(dir: string, keep: (rel: string) => boolean): string[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .map((f) => join(dir, f))
    .filter((rel) => SOURCE_EXT.test(rel) && !rel.includes("node_modules") && keep(rel));
}

const testFiles = [...tsFiles("tests", () => true), ...tsFiles("scripts", (rel) => TEST_FILE.test(rel))].filter((f) => f !== SELF);
const sourceFiles = [...tsFiles("scripts", (rel) => !TEST_FILE.test(rel)), ...tsFiles("src", (rel) => !TEST_FILE.test(rel))];

describe("tests never take the real deploy lock", () => {
  it("no test file locks a fixed name (the real deploy lock included) or uses DEPLOY_LOCK", () => {
    const found = testFiles.flatMap((f) => violations(f, readFileSync(join(root, f), "utf8")));
    expect(testFiles.length).toBeGreaterThan(0);
    expect(found.map((v) => `${v.file}:${v.line}  ${v.text}`), 'lock a per-run name like `deploy-test-${pid}-${hex}` instead').toEqual([]);
  });

  it("DEPLOY_LOCK is used only by the production deploy path", () => {
    const users = sourceFiles
      .filter((rel) => rel !== DEFINITION)
      .filter((f) => /\bDEPLOY_LOCK\b/.test(readFileSync(join(root, f), "utf8")));
    expect(users).toEqual([PRODUCTION_ACQUIRER]);
  });

  it("non-test code locks a fixed literal only from the allow-list, and never \"deploy\"", () => {
    const found = sourceFiles.flatMap((f) => sourceViolations(f, readFileSync(join(root, f), "utf8")));
    expect(sourceFiles.length).toBeGreaterThan(0);
    expect(found.map((v) => `${v.file}:${v.line}  ${v.text}`), "lock a per-run name, or add the literal to ALLOWED_LITERALS with the reviewer's agreement").toEqual([]);
    expect(Object.values(ALLOWED_LITERALS).flat()).not.toContain("deploy");
  });

  it("the non-test scan flags a literal in scripts/ but not an allowed one, a template, or a test file", () => {
    for (const sample of ['await acquireLock("deploy");', "await withLock('deploy', fn);", "await acquireLock(`deploy`);", 'await acquireLock("some-fixed-name");', 'await withLockRetry("some-fixed-name", 1, fn);'])
      expect(sourceViolations("scripts/lib/e2e-stage.ts", sample), sample).toHaveLength(1);
    expect(sourceViolations("scripts/lib/cd/run.ts", 'await acquireLock("cd");')).toEqual([]);
    expect(sourceViolations("scripts/lib/cd/run.ts", 'await acquireLock("deploy");')).toHaveLength(1);
    expect(sourceViolations("scripts/pipeline.ts", 'await withLock("cd", fn);')).toHaveLength(1);
    expect(sourceViolations("scripts/lib/ports.ts", "await acquireLock(`port-${port}`);")).toEqual([]);
    expect(sourceFiles.some((f) => TEST_FILE.test(f))).toBe(false);
    for (const ok of ["a.mts", "a.tsx", "a.cjs", "a.js"]) expect(SOURCE_EXT.test(ok), ok).toBe(true);
    expect(SOURCE_EXT.test("a.json")).toBe(false);
    expect(TEST_FILE.test("a.test.mts")).toBe(true);
    expect(TEST_FILE.test("a.mts")).toBe(false);
  });

  it("the scan catches every way to take the real lock", () => {
    const bad = [
      'await acquireLock("deploy");',
      "await acquireLock('deploy', opts);",
      "await acquireLock(`deploy`);",
      'await withLock( "deploy", async () => {});',
      "await acquireLock(DEPLOY_LOCK);",
      'await acquireLock("deploy-tests");',
      'await withLock("testing-db-sweep", fn);',
      'await acquireLock(\n  "deploy");',
    ];
    for (const sample of bad) expect(violations("sample.ts", sample), sample).toHaveLength(1);
    const fine = ["await acquireLock(`deploy-test-${process.pid}-${hex}`);", "await acquireLock(lockName);", "await withLock(name, fn);"];
    for (const sample of fine) expect(violations("sample.ts", sample), sample).toEqual([]);
  });

  it("N1: acquireLockForTest (the fake-session seam) appears only in lock.ts and test files", () => {
    const files = tsFiles("scripts", () => true).concat(tsFiles("src", () => true), tsFiles("tests", () => true));
    const users = files.filter((f) => f !== SELF).flatMap((f) => seamUsers(f, readFileSync(join(root, f), "utf8")));
    expect(users).toEqual([]);
    expect(seamUsers("scripts/lib/deploy/pipeline.ts", "await acquireLockForTest(n, o, s);")).toHaveLength(1);
    expect(seamUsers("scripts/lib/x.test.ts", "await acquireLockForTest(n, o, s);")).toEqual([]);
    expect(seamUsers(DEFINITION, "export async function acquireLockForTest() {}")).toEqual([]);
  });

  it("N2: production code passes only DEPLOY_SETTLE_MS (or the plan's copy of it) as a settle bound", () => {
    const files = tsFiles("scripts", (rel) => !rel.endsWith(".test.ts"));
    const found = files.flatMap((f) => settleViolations(f, readFileSync(join(root, f), "utf8")));
    expect(files.length).toBeGreaterThan(0);
    expect(found).toEqual([]);
    const bad = ["guardRun(lock, log, { settleMs: 0 });", "settleMs: 1_000,", "guardRun(lock, log, { settleMs });", "const plan = { settleMs: DEPLOY_SETTLE_MS / 2 };"];
    for (const sample of bad) expect(settleViolations("scripts/lib/deploy/pipeline.ts", sample), sample).toHaveLength(1);
    const fine = ["guardRun(lock, log, { settleMs: plan.settleMs });", "settleMs: DEPLOY_SETTLE_MS,", "opts: { settleMs: number }", "until = lock.acquiredAt + opts.settleMs;"];
    for (const sample of fine) expect(settleViolations("scripts/lib/deploy/pipeline.ts", sample), sample).toEqual([]);
    expect(settleViolations("scripts/lib/deploy/x.test.ts", "settleMs: 0")).toEqual([]);
  });

  it("N3: every deploy-lock holder uses the default lock options that DEPLOY_SETTLE_MS assumes", () => {
    const source = readFileSync(join(root, PRODUCTION_ACQUIRER), "utf8");
    expect([...source.matchAll(DEPLOY_LOCK_CALL)].length).toBeGreaterThan(0);
    expect(deployLockCallViolations(source)).toEqual([]);
    expect(deployLockCallViolations("lock = await acquireLock(DEPLOY_LOCK, { checkBudgetMs: 120_000 });")).toHaveLength(1);
    expect(deployLockCallViolations("lock = await acquireLock(DEPLOY_LOCK, { heartbeatMs: 50 });")).toHaveLength(1);
    expect(deployLockCallViolations("lock = await acquireLock(DEPLOY_LOCK);")).toEqual([]);
  });
});
