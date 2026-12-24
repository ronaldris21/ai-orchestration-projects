// CLK-131: nothing under `pnpm pipeline ci` runs `docker compose config` (it reads the shell and env files). The infra
// files are parsed in-process by tests/unit/helpers/compose-yaml.ts. This scan fails on any `compose` ... `config` pair
// in one statement of tests/ or scripts/ (comments skipped, line breaks ignored), and on any call to the helpers that run
// it (composeConfig, composeService, composeSettings, composeContainer, applyLiveMemory), outside the allow-list. A
// second check fails when an exported function of scripts/lib/deploy/db-container.ts reaches one of them (directly or
// through another function) and is not in that list.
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
/** Every export of scripts/lib/deploy/db-container.ts that runs `docker compose config` for its caller, directly or through another. */
const HELPERS = ["composeConfig", "composeService", "composeSettings", "composeContainer", "applyLiveMemory"];
const DB_CONTAINER = "scripts/lib/deploy/db-container.ts";

const callOf = (names: string[]) => new RegExp(`\\b(?:${names.join("|")})\\s*\\(`, "g");
const HELPER_CALL = callOf(HELPERS);

const blank = (m: string) => m.replace(/[^\n]/g, " ");

/** Comments blanked out, newlines kept, so offsets still map to the real line numbers. */
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^[ \t]*\/\/.*$/gm, blank);

/**
 * Exported functions of `text` that end up calling a listed helper, directly or through any other function of the file
 * (exported or not, e.g. `updateLive`), yet are not in `listed`: the next wrapper around `docker compose config` fails
 * here instead of slipping past the call scan.
 */
function unlistedWrappers(text: string, listed: string[]): string[] {
  const code = withoutComments(text);
  const decls = [...code.matchAll(/^(export\s+)?(?:async\s+)?(?:function\s+(\w+)|const\s+(\w+)\s*=)/gm)];
  const bodies = decls.map((d, i) => ({ name: (d[2] ?? d[3])!, exported: !!d[1], body: code.slice(d.index, decls[i + 1]?.index) }));
  const tainted = new Set(listed);
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of bodies) {
      const others = [...tainted].filter((n) => n !== f.name);
      if (!tainted.has(f.name) && others.length && callOf(others).test(f.body)) grew = !!tainted.add(f.name);
    }
  }
  return bodies.filter((f) => f.exported && tainted.has(f.name) && !listed.includes(f.name)).map((f) => f.name);
}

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

  it.each(["composeService", "composeSettings", "composeContainer", "applyLiveMemory"])("flags a call to %s, not an import or a comment", (fn) => {
    expect(composeConfigLines(`await ${fn}(args, "db-test");`)).toEqual([1]);
    expect(composeConfigLines(`await ${fn}\n  (args);`)).toEqual([1]);
    expect(composeConfigLines(`import { ${fn} } from "./db-container";\n// ${fn}(args)\n`)).toEqual([]);
  });

  it("does not flag `compose` and `config` in separate statements", () => {
    expect(composeConfigLines('const a = "compose";\nconst b = "config";')).toEqual([]);
  });

  describe("every db-container export that reaches the compose helpers is on the list", () => {
    const base = [
      "export async function composeConfig(a: string[]) { return spawn(a); }",
      "export const composeSettings = async (a: string[]) => (await composeConfig(a)).settings;",
      "async function updateLive(a: string[]) { return composeSettings(a); }",
      "export async function applyLiveMemory(a: string[]) { return updateLive(a); }",
      "export function parseDuration(t: string) { return t.length; }",
    ];
    const listed = ["composeConfig", "composeSettings", "applyLiveMemory"];

    it("passes when every wrapper is listed, and ignores functions that never reach a helper", () => {
      expect(unlistedWrappers(base.join("\n"), listed)).toEqual([]);
    });

    it("flags a new exported wrapper that calls a listed helper", () => {
      const text = [...base, "export async function composeContainer(a: string[]) {", "  return (await composeConfig(a)).id;", "}"].join("\n");
      expect(unlistedWrappers(text, listed)).toEqual(["composeContainer"]);
    });

    it("flags a wrapper that only reaches a helper through an unexported function", () => {
      const text = [...base, "export const refresh = (a: string[]) => updateLive(a);"].join("\n");
      expect(unlistedWrappers(text, listed)).toEqual(["refresh"]);
    });

    it("flags a wrapper two hops from a helper, and ignores a mention in a comment", () => {
      const text = [...base, "export const a = (x: string[]) => refresh(x);", "const refresh = (x: string[]) => composeSettings(x);", "// export const b = () => composeConfig([]);"].join("\n");
      expect(unlistedWrappers(text, listed)).toEqual(["a"]);
    });

    it("finds none in scripts/lib/deploy/db-container.ts", () => {
      expect(unlistedWrappers(readFileSync(`${ROOT}${DB_CONTAINER}`, "utf8"), HELPERS)).toEqual([]);
    });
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
