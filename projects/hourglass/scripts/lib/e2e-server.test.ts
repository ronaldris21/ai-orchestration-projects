// CLK-180: the deploy's release gate runs the e2e suite against the release image, so the image must get the same app
// settings as CI's e2e server. S4-R2's gate failed every CSP spec because only CI's server had HOURGLASS_CSP=enforce.
// CI's side is the env the standalone server is really spawned with; the gate's side is the real `docker run` argv.
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startThrowawayApp } from "./deploy/docker";
import type { RunResult } from "./deploy/exec";
import { CI_E2E_SERVER, E2E_SERVER_SETTINGS } from "./e2e-server";
import { PROJECT_ROOT } from "./env";
import { launchStandalone } from "./server";

const PER_INSTANCE = new Set(["PATH", "PORT", "HOSTNAME", "APP_URL", "BETTER_AUTH_URL", "BETTER_AUTH_SECRET", "DATABASE_URL"]);

// Settings CI's e2e server has and the release gate leaves out on purpose, each with its reason.
const CI_ONLY: Record<string, string> = {
  AUTH_RATE_LIMIT_PROFILE:
    "deploy code never passes it (src/lib/rate-limit-profile.test.ts); the gate's fresh container stays inside the standard sign-up limit (CLK-102)",
};

const CI = "ci_1733500000000_abc123";

async function ciSpawnEnv(): Promise<Record<string, string>> {
  let env: Record<string, string> = {};
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), exitCode: 0, signalCode: null });
  const spawnChild = ((_cmd: string, _args: readonly string[], options: { env: Record<string, string> }) => {
    env = { ...options.env };
    return child;
  }) as never;
  const server = launchStandalone({ databaseUrl: "postgres://u:p@127.0.0.1:54322/x", ...CI_E2E_SERVER, quiet: true }, 3333, spawnChild);
  await server.stop();
  return env;
}

const ciE2eSettings = async (): Promise<Record<string, string>> =>
  Object.fromEntries(Object.entries(await ciSpawnEnv()).filter(([name]) => !PER_INSTANCE.has(name) && !(name in CI_ONLY)));

async function releaseGateArgv(): Promise<string[]> {
  const argv: string[][] = [];
  const run = (async (_cmd: string, args: readonly string[]): Promise<RunResult> => {
    argv.push([...args]);
    return { code: 0, out: "", err: "" };
  }) as never;
  await startThrowawayApp("0123456789abcdef0123456789abcdef01234567", CI, `postgres://u:p@db-test:5432/${CI}`, "regression", {
    run,
    claim: async () => ({ port: 3333, release: async () => {} }),
  });
  return argv.find((a) => a[0] === "run") ?? [];
}

async function releaseGateSettings(): Promise<Record<string, string>> {
  const args = await releaseGateArgv();
  const settings: Record<string, string> = {};
  args.forEach((a, i) => {
    if (args[i - 1] !== "-e" && args[i - 1] !== "--env") return;
    const eq = a.indexOf("=");
    const name = eq < 0 ? a : a.slice(0, eq);
    if (!PER_INSTANCE.has(name)) settings[name] = a.slice(eq + 1);
  });
  return settings;
}

const sourceFiles = (dir: string): string[] =>
  readdirSync(join(PROJECT_ROOT, dir), { recursive: true, encoding: "utf8" })
    .filter((rel) => /\.tsx?$/.test(rel) && !rel.endsWith(".test.ts") && !rel.includes("node_modules"))
    .map((rel) => join(dir, rel));

describe("the release gate's container and CI's e2e server", () => {
  it("get the same app settings, both ways, apart from per-instance values and the listed CI-only ones", async () => {
    expect(await releaseGateSettings()).toEqual(await ciE2eSettings());
  });

  it("the gate passes no env file, so every setting is in the compared argv", async () => {
    expect((await releaseGateArgv()).filter((a) => a.startsWith("--env-file"))).toEqual([]);
  });

  it("both enforce the script CSP, the mode the CSP specs assert", () => {
    expect(E2E_SERVER_SETTINGS.HOURGLASS_CSP).toBe("enforce");
  });

  it("each CI-only setting is one CI's server really has, with a reason", async () => {
    const env = await ciSpawnEnv();
    for (const [name, why] of Object.entries(CI_ONLY)) {
      expect(env).toHaveProperty(name);
      expect(why.length).toBeGreaterThan(20);
    }
  });

  it("every e2e server is started with CI_E2E_SERVER, not its own options", () => {
    const texts = ["scripts", "tests"].flatMap(sourceFiles).map((file) => ({ file, text: readFileSync(join(PROJECT_ROOT, file), "utf8") }));
    const calls = texts.flatMap(({ file, text }) => [...text.matchAll(/startStandalone\(\{([^}]*)\}\)/g)].map((m) => ({ file, args: m[1] ?? "" })));
    const allCalls = texts.flatMap(({ text }) => [...text.matchAll(/(?<!function )startStandalone\(/g)]);
    expect(calls, "every startStandalone call passes its options inline").toHaveLength(allCalls.length);
    const launches = texts.filter(({ file, text }) => file !== "scripts/lib/server.ts" && /launchStandalone\(/.test(text)).map(({ file }) => file);
    expect(launches, "only startStandalone, which claims the port, calls launchStandalone").toEqual([]);
    const e2e = calls.filter((c) => !/appEnv:\s*"preview"/.test(c.args));
    expect(e2e.map((c) => c.file).sort()).toEqual([
      "scripts/e2e.ts",
      "tests/e2e/csp-report.spec.ts",
      "tests/e2e/error-logging.spec.ts",
      "tests/e2e/hg.spec.ts",
      "tests/e2e/session-isolation.spec.ts",
      "tests/e2e/session-isolation.spec.ts",
      "tests/e2e/system-pages.spec.ts",
    ]);
    for (const c of e2e) {
      expect(c.args, c.file).toContain("...CI_E2E_SERVER");
      expect(c.args, c.file).not.toMatch(/appEnv|rateLimitProfile/);
    }
  });
});
