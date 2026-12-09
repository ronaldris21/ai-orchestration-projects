// CLK-131: nothing under `pnpm pipeline ci` runs `docker compose config` (it reads the shell and env files). The infra
// files are parsed in-process by tests/unit/helpers/compose-yaml.ts. This scan fails on any `compose` ... `config` pair
// in a line of tests/ or scripts/ that isn't a comment.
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
};

const CALL = /\bcompose\b.*\bconfig\b/;

function composeConfigLines(text: string): number[] {
  return text.split("\n").flatMap((line, i) => (/^\s*(\/\/|\*|\/\*)/.test(line) || !CALL.test(line) ? [] : [i + 1]));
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
    expect(composeConfigLines("a\n// docker compose config is not run here\n * compose config\nok()")).toEqual([]);
  });

  it("finds no `compose` ... `config` line in tests/ or scripts/ outside the allow-list", () => {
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
