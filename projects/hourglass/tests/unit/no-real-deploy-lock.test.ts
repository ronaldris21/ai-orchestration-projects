// Enforces class `ci-shares-deploy-lock`: tests and CI stages must never take the real `deploy` lock, or a parallel
// `pnpm pipeline ci` fails because someone's deploy (or another CI run) holds it. Tests lock a per-run name such as
// `deploy-test-<pid>-<hex>`; only scripts/lib/deploy/pipeline.ts acquires DEPLOY_LOCK.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const SELF = "tests/unit/no-real-deploy-lock.test.ts";
const PRODUCTION_ACQUIRER = "scripts/lib/deploy/pipeline.ts";
const DEFINITION = "scripts/lib/lock.ts";

const REAL_NAME_LITERAL = /\b(?:acquireLock|withLock)\(\s*(["'`])deploy\1/;
const CONSTANT = /\bDEPLOY_LOCK\b/;

type Violation = { file: string; line: number; text: string };

function violations(file: string, source: string): Violation[] {
  return source.split("\n").flatMap((text, i) => (REAL_NAME_LITERAL.test(text) || CONSTANT.test(text) ? [{ file, line: i + 1, text: text.trim() }] : []));
}

function tsFiles(dir: string, keep: (rel: string) => boolean): string[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .map((f) => join(dir, f))
    .filter((rel) => /\.ts$/.test(rel) && !rel.includes("node_modules") && keep(rel));
}

const testFiles = [...tsFiles("tests", () => true), ...tsFiles("scripts", (rel) => rel.endsWith(".test.ts"))].filter((f) => f !== SELF);

describe("tests never take the real deploy lock", () => {
  it("no test file acquires the literal \"deploy\" lock or uses DEPLOY_LOCK", () => {
    const found = testFiles.flatMap((f) => violations(f, readFileSync(join(root, f), "utf8")));
    expect(testFiles.length).toBeGreaterThan(0);
    expect(found.map((v) => `${v.file}:${v.line}  ${v.text}`), 'lock a per-run name like `deploy-test-${pid}-${hex}` instead').toEqual([]);
  });

  it("DEPLOY_LOCK is used only by the production deploy path", () => {
    const users = tsFiles("scripts", (rel) => !rel.endsWith(".test.ts") && rel !== DEFINITION)
      .concat(tsFiles("src", (rel) => !rel.endsWith(".test.ts")))
      .filter((f) => CONSTANT.test(readFileSync(join(root, f), "utf8")));
    expect(users.map((f) => relative(".", f))).toEqual([PRODUCTION_ACQUIRER]);
  });

  it("the scan catches every way to take the real lock", () => {
    const bad = [
      'await acquireLock("deploy");',
      "await acquireLock('deploy', opts);",
      "await acquireLock(`deploy`);",
      'await withLock( "deploy", async () => {});',
      "await acquireLock(DEPLOY_LOCK);",
    ];
    for (const sample of bad) expect(violations("sample.ts", sample), sample).toHaveLength(1);
    const fine = ['await acquireLock("deploy-test-1-ab");', "await acquireLock(lockName);", 'await withLock("testing-db-sweep", fn);'];
    for (const sample of fine) expect(violations("sample.ts", sample), sample).toEqual([]);
  });
});
