// Deploy code runs in tests only on a stand-in target under the recording docker stub, never on app-test or app-prod
// (CLK-120). The real targets (`APP[...]`, `REAL_COMPOSE`) are named only where they cannot reach a docker call: a
// test that builds their argv, and the table of targets that must be refused before any call.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SELF = "tests/unit/no-real-app-swap.test.ts";
const ALLOWED = new Set(["scripts/lib/deploy/compose-target.test.ts", "tests/unit/fixtures/bad-targets.ts", SELF]);
const REAL_TARGET = /\bAPP\s*\[|\bREAL_COMPOSE\b/;

function testFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) return [];
    if (statSync(path).isDirectory()) return testFiles(path);
    return /\.(test|spec)\.ts$|\/fixtures\/|\/helpers\//.test(path) && path.endsWith(".ts") ? [path] : [];
  });
}

describe("no test names a real deploy target", () => {
  it("catches the references it exists for (self-test)", () => {
    expect(REAL_TARGET.test('await swapApp(APP["app-prod"], sha, "")')).toBe(true);
    expect(REAL_TARGET.test('const t = APP["app-test"];')).toBe(true);
    expect(REAL_TARGET.test("const t = { ...APP [service] };")).toBe(true);
    expect(REAL_TARGET.test("swapApp({ kind: 'compose', compose: REAL_COMPOSE })")).toBe(true);
    expect(REAL_TARGET.test("await swapApp(standIn(dir), A, '')")).toBe(false);
  });

  it("finds none in tests/, scripts/ or src/ test, fixture and helper files outside the allow-list", () => {
    const files = ["tests", "scripts", "src"].flatMap((d) => testFiles(join(ROOT, d)));
    expect(files.length).toBeGreaterThan(20);
    const names = files.filter((f) => REAL_TARGET.test(readFileSync(f, "utf8"))).map((f) => relative(ROOT, f));
    expect(names.filter((f) => !ALLOWED.has(f))).toEqual([]);
  });
});
