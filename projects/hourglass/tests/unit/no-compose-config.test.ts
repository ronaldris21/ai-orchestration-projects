// CLK-131: nothing under `pnpm pipeline ci` runs `docker compose config` (it reads the shell and env files). The infra
// files are parsed in-process by tests/unit/helpers/compose-yaml.ts. This scan fails on any `compose` ... `config` pair
// in one statement of tests/ or scripts/ (comments skipped, line breaks ignored), and on any call to the helpers that run
// it (composeConfig, composeService, composeSettings, applyLiveMemory), outside the allow-list.
import { readFileSync, readdirSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SELF = "tests/unit/no-compose-config.test.ts";

/** Deploy-time tooling and refusal-policy fixtures. None is a CI stage and none of them runs in CI against real compose. */
const ALLOWED: Record<string, string> = {
  "scripts/lib/deploy/db-container.ts": "`pnpm mem` and the deploy read the live project; tests mock ./exec",
  "tests/unit/helpers/docker-policy.ts": "the recording stub's allow rules; the stub runs no program",
  "tests/unit/docker-policy.test.ts": "feeds argv rows to those rules",
  "tests/unit/deploy-compose-path.test.ts": "recording-stub argv filter",
  "tests/unit/fixtures/compose-path-deploy.ts": "child of that test: applyLiveMemory against the recording stub",
  "scripts/lib/deploy/db-container.test.ts": "applyLiveMemory with ./exec mocked",
  "scripts/lib/deploy/pipeline.ts": "deploy: applyLiveMemory on db-test after the swap; not a CI stage",
  "scripts/lib/cd/develop.ts": "continuous deploy of development: applyLiveMemory on db-dev; not a CI stage",
  "scripts/mem-guards.ts": "`pnpm mem` reads the live project's compose config; not a CI stage",
};

/** `compose` ... `config` inside one statement (no `;` between), however many lines it spans: a shell string or an argv. */
const SPAWN = /\bcompose\b[^;]{0,300}?\bconfig\b/g;
/** The helpers that run `docker compose config` for their caller. */
const HELPER_CALL = /\b(?:composeConfig|composeService|composeSettings|applyLiveMemory)\s*\(/g;

const blank = (m: string) => m.replace(/[^\n]/g, " ");

/** Comments blanked out, newlines kept, so offsets still map to the real line numbers. */
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^[ \t]*\/\/.*$/gm, blank);

function composeConfigLines(text: string): number[] {
  const code = withoutComments(text);
  const lines = [...code.matchAll(SPAWN), ...code.matchAll(HELPER_CALL)].map((m) => code.slice(0, m.index).split("\n").length);
  return [...new Set(lines)].sort((a, b) => a - b);
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === "node_modules" || e.name.startsWith(".")) return [];
    const path = `${dir}${e.name}`;
    if (e.isDirectory()) return sources(`${path}/`);
    return /\.(ts|tsx|mts|js|mjs|sh)$/.test(e.name) ? [path] : [];
  });
}

describe("no docker compose config under CI", () => {
  it("flags a planted spawn, in argv or shell form, and skips comments", () => {
    expect(composeConfigLines('spawnSync("docker", ["compose", "-f", f, "config"]);')).toEqual([1]);
    expect(composeConfigLines("execSync(`docker compose config --format json`)")).toEqual([1]);
    expect(composeConfigLines("a\n// docker compose config is not run here\n/**\n * compose config\n */\nok()")).toEqual([]);
    expect(composeConfigLines("a();\n/* docker\n compose\n config */\nb();")).toEqual([]);
  });

  it("flags the split argv that tests/integration/compose-logging.test.ts used to spawn", () => {
    const planted = [
      "const r = spawnSync(",
      '  "docker",',
      "  [",
      '    "compose", "-f", join(infra, "docker-compose.yml"), "-f", join(infra, "docker-compose.app-dev.yml"),',
      '    "--profile", "app", "--profile", "app-dev", "config", "--format", "json", "--no-env-resolution",',
      "  ],",
      '  { encoding: "utf8" },',
      ");",
    ].join("\n");
    expect(composeConfigLines(planted)).toEqual([4]);
  });

  it("flags the multi-line `await composeConfig(files)` that tests/integration/compose-memory.test.ts used to run", () => {
    const planted = ["beforeAll(async () => {", "  const config = await", "    composeConfig(files);", "});"].join("\n");
    expect(composeConfigLines(planted)).toEqual([3]);
    expect(composeConfigLines("const config = await composeConfig(files);")).toEqual([1]);
  });

  it.each(["composeService", "composeSettings", "applyLiveMemory"])("flags a call to %s, not an import or a comment", (fn) => {
    expect(composeConfigLines(`await ${fn}(args, "db-test");`)).toEqual([1]);
    expect(composeConfigLines(`await ${fn}\n  (args);`)).toEqual([1]);
    expect(composeConfigLines(`import { ${fn} } from "./db-container";\n// ${fn}(args)\n`)).toEqual([]);
  });

  it("does not flag `compose` and `config` in separate statements", () => {
    expect(composeConfigLines('const a = "compose";\nconst b = "config";')).toEqual([]);
  });

  it("finds no `compose` ... `config` statement or compose-config helper call in tests/ or scripts/ outside the allow-list", () => {
    const hits = ["tests/", "scripts/"]
      .flatMap((d) => sources(`${ROOT}${d}`))
      .map((p) => relative(ROOT, p))
      .filter((p) => p !== SELF && !(p in ALLOWED))
      .flatMap((p) => composeConfigLines(readFileSync(`${ROOT}${p}`, "utf8")).map((n) => `${p}:${n}`));
    expect(hits).toEqual([]);
  });

  it("allow-list entries exist and still need their entry", () => {
    for (const p of Object.keys(ALLOWED)) expect(composeConfigLines(readFileSync(`${ROOT}${p}`, "utf8")), p).not.toEqual([]);
  });
});
