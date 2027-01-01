// Enforces class `checks-need-the-deploy`: `pnpm pipeline ci`, `preview`, `status` and every script a CI stage runs can
// go to another product without the machinery that deploys this one. They reach it through one file, which lists the
// deploy commands, and they name no port: those are in src/config/ports.ts (CLK-474).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { CI_STAGES } from "../../scripts/lib/ci-stages";
import { DEPLOY_STAGE } from "../../scripts/lib/deploy-test-paths";
import { PORTS } from "../../src/config/ports";
import { importTarget } from "./support/module-boundary";

const root = join(import.meta.dirname, "../..");
const read = (file: string) => readFileSync(join(root, file), "utf8");

const DEPLOY_SIDE = "scripts/lib/pipeline-commands.ts";
const PORTS_FILE = "src/config/ports.ts";
const MACHINERY = /^scripts\/(lib\/deploy|lib\/cd|hg)\/|^scripts\/hg\.ts$/;

/** The scripts that the package.json commands of the CI stages start. The deploy stage is the product's. */
const packageScripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
const stageScripts = CI_STAGES.filter((stage) => stage !== DEPLOY_STAGE).flatMap((stage) => packageScripts[stage]?.match(/scripts\/[\w/-]+\.ts/g) ?? []);

const SEEDS = [
  "scripts/pipeline.ts",
  "scripts/lib/ci-slots.ts",
  "scripts/lib/ci-stages.ts",
  ...stageScripts,
  // What vitest and Playwright load before the first test.
  "vitest.config.ts",
  "tests/integration/global-setup.ts",
  "playwright.config.ts",
  "playwright.visual.config.ts",
  "tests/e2e/fixtures/e2e-target-setup.ts",
];

/** The project files that `source`, the text of `file`, imports: types too, since they don't compile without their file. */
function importsIn(file: string, source: string): string[] {
  return ts
    .preProcessFile(source, true, true)
    .importedFiles.map((i) => importTarget(i.fileName, file).replace(/\.js$/, ""))
    .filter((target) => /^(src|scripts|tests)\//.test(target))
    .map((target) => {
      const found = [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`].find((f) => /\.\w+$/.test(f) && existsSync(join(root, f)));
      if (!found) throw new Error(`${file}: cannot resolve ${target}`);
      return found;
    });
}

/** Every file reachable from `seeds` without going through DEPLOY_SIDE, with the file that first led to it. */
function closure(seeds: readonly string[], source = read): Map<string, string> {
  const found = new Map(seeds.map((seed) => [seed, "(seed)"]));
  for (const file of found.keys()) {
    if (file === DEPLOY_SIDE || MACHINERY.test(file)) continue;
    for (const next of importsIn(file, source(file))) if (!found.has(next)) found.set(next, file);
  }
  return found;
}

const machineryIn = (files: Map<string, string>) => [...files].filter(([file]) => MACHINERY.test(file)).map(([file, from]) => `${from} -> ${file}`);

/** Ports that stand for one thing only. 3000 is also what the server listens on inside a container, and a usual timeout. */
const isPort = (n: number) =>
  [...Object.values(PORTS.db), PORTS.app.testing, PORTS.app.production].includes(n as never) || (n >= PORTS.previews.from && n <= PORTS.previews.to);

/** The ports in the code of a file: numbers, and digits inside strings. Comments may name them. */
function portsIn(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    const text = ts.isNumericLiteral(node) || ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node) ? node.text : "";
    for (const [digits] of text.matchAll(/(?<!\d)\d{4,5}(?!\d)/g)) if (isPort(Number(digits))) out.push(`${file}: ${digits}`);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return out;
}

const files = closure(SEEDS);

describe("the checks travel without the deploy machinery", () => {
  it("reads the scripts the stages really run", () => {
    expect(stageScripts).toEqual(expect.arrayContaining(["scripts/check-migrations.ts", "scripts/build.ts", "scripts/e2e.ts", "scripts/visual.ts"]));
    for (const file of ["scripts/lib/db.ts", "scripts/lib/lock.ts", "scripts/lib/preview.ts", "scripts/lib/server.ts", "src/db/target-guard.ts"]) expect([...files.keys()]).toContain(file);
  });

  it(`imports nothing from the deploy, continuous-deploy or hg folders, except through ${DEPLOY_SIDE}`, () => {
    expect(machineryIn(files)).toEqual([]);
    expect([...files].filter(([file]) => file === DEPLOY_SIDE)).toEqual([[DEPLOY_SIDE, "scripts/pipeline.ts"]]);
  });

  it(`names no port outside ${PORTS_FILE}`, () => {
    const named = [...files.keys()].filter((f) => f !== DEPLOY_SIDE && f !== PORTS_FILE && /\.tsx?$/.test(f)).flatMap((f) => portsIn(f, read(f)));
    expect(named).toEqual([]);
  });

  it("sees a planted import, a type-only one and one file further too, and a planted port", () => {
    const planted = (file: string, line: string) => (f: string) => (f === file ? `${line}\n${read(f)}` : read(f));
    expect(machineryIn(closure(SEEDS, planted("scripts/lib/ci-slots.ts", 'import { git } from "./cd/exec";')))).toEqual(["scripts/lib/ci-slots.ts -> scripts/lib/cd/exec.ts"]);
    expect(machineryIn(closure(SEEDS, planted("scripts/lib/proc.ts", 'import type { X } from "./deploy/docker";')))).toEqual(["scripts/lib/proc.ts -> scripts/lib/deploy/docker.ts"]);
    const { testing } = PORTS.db;
    expect(portsIn("a.ts", `const a = ${testing}; const b = "localhost:${testing}/x"; const c = \`\${h}:${testing}/\${d}\`; // ${testing}\nconst d = "1${testing}";`)).toHaveLength(3);
  });
});
