// Deploy code runs in tests only on a stand-in target under the recording docker stub, never on app-test or app-prod
// (CLK-120). A test that needs a real target's argv builds it with appUpArgv/composeArgs, which only return arrays.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const DEPLOY_ON_REAL = /\b(swapApp|runningImage|swapBack|applyLiveMemory)\s*\(\s*(APP\b|REAL_COMPOSE\b|\[\s*"-f"\s*,\s*COMPOSE_FILE)/;

function testFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name === ".next" || name.startsWith(".")) return [];
    if (statSync(path).isDirectory()) return testFiles(path);
    return /\.(test|spec)\.ts$|\/fixtures\/|\/helpers\//.test(path) && path.endsWith(".ts") ? [path] : [];
  });
}

describe("no test calls a deploy function on a real target", () => {
  it("catches the calls it exists for (self-test)", () => {
    expect(DEPLOY_ON_REAL.test('await swapApp(APP["app-prod"], sha, "")')).toBe(true);
    expect(DEPLOY_ON_REAL.test('await runningImage( APP[service])')).toBe(true);
    expect(DEPLOY_ON_REAL.test('await applyLiveMemory(["-f", COMPOSE_FILE], "db-test", log)')).toBe(true);
    expect(DEPLOY_ON_REAL.test("await swapApp(standIn(dir), A, '')")).toBe(false);
  });

  it("finds none in tests/, scripts/ or src/ test and fixture files", () => {
    const files = ["tests", "scripts", "src"].flatMap((d) => testFiles(join(ROOT, d))).filter((f) => f !== SELF);
    expect(files.length).toBeGreaterThan(20);
    const hits = files.filter((f) => DEPLOY_ON_REAL.test(readFileSync(f, "utf8"))).map((f) => relative(ROOT, f));
    expect(hits).toEqual([]);
  });
});
