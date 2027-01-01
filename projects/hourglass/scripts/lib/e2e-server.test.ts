// CLK-180: the deploy's release gate runs the e2e suite against the release image, so the image must get the same app
// settings as CI's e2e server. S4-R2's gate failed every CSP spec because only CI's server had HOURGLASS_CSP=enforce.
// CI's side is the env the standalone server is really spawned with; the gate's side is the real `docker run` argv.
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startThrowawayApp } from "./deploy/docker";
import type { RunResult } from "./deploy/exec";
import { e2eServerCallers, e2eServerProblems, readSources } from "./e2e-callers";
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

async function ciSpawnEnv(over: { sharedDatabase?: true } = {}): Promise<Record<string, string>> {
  let env: Record<string, string> = {};
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), exitCode: 0, signalCode: null });
  const spawnChild = ((_cmd: string, _args: readonly string[], options: { env: Record<string, string> }) => {
    env = { ...options.env };
    return child;
  }) as never;
  const server = launchStandalone({ databaseUrl: "postgres://u:p@127.0.0.1:54322/x", ...CI_E2E_SERVER, ...over, quiet: true }, 3333, spawnChild);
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

describe("the release gate's container and CI's e2e server", () => {
  it("get the same app settings, both ways, apart from per-instance values and the listed CI-only ones", async () => {
    expect(await releaseGateSettings()).toEqual(await ciE2eSettings());
  });

  it("the gate passes no env file, so every setting is in the compared argv", async () => {
    expect((await releaseGateArgv()).filter((a) => a.startsWith("--env-file"))).toEqual([]);
  });

  // Each server has its own secret: one that took a message of another could not open it, and would give up on it.
  it("a second server on the suite's database sends no email", async () => {
    expect((await ciSpawnEnv()).EMAIL_TRANSPORT).toBe("mailbox");
    expect((await ciSpawnEnv({ sharedDatabase: true })).EMAIL_TRANSPORT).toBe("");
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
    const sources = readSources(PROJECT_ROOT, ["scripts", "tests"]);
    expect(e2eServerCallers(sources), "the scan finds the callers that import ./e2e-server").not.toEqual([]);
    expect(e2eServerProblems(sources)).toEqual([]);
  });
});

describe("e2eServerProblems", () => {
  const compliant = `import { CI_E2E_SERVER } from "../../scripts/lib/e2e-server";
const server = await startStandalone({ databaseUrl, ...CI_E2E_SERVER, quiet: true });
`;
  const preview = 'const server = await startStandalone({ databaseUrl, appEnv: "preview", rateLimitProfile: "e2e", quiet: true });\n';

  it("needs no edit here for a new caller: a fixture caller file on disk is found and passes", () => {
    const root = mkdtempSync(join(tmpdir(), "e2e-callers-"));
    try {
      mkdirSync(join(root, "tests", "e2e"), { recursive: true });
      mkdirSync(join(root, "scripts"));
      writeFileSync(join(root, "tests", "e2e", "brand-new.spec.ts"), compliant);
      writeFileSync(join(root, "tests", "e2e", "ignored.test.ts"), "startStandalone({ appEnv: 'x' })");
      const sources = readSources(root, ["tests", "scripts"]);
      expect(e2eServerCallers(sources)).toEqual(["tests/e2e/brand-new.spec.ts"]);
      expect(e2eServerProblems(sources)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("lets a preview server pick its own options", () => {
    expect(e2eServerProblems([{ file: "scripts/lib/preview.ts", text: preview }])).toEqual([]);
  });

  it.each([
    ["its own options instead of CI_E2E_SERVER", "tests/e2e/own.spec.ts", 'await startStandalone({ databaseUrl, appEnv: "e2e", quiet: true });', /own\.spec\.ts.*CI_E2E_SERVER/],
    ["CI_E2E_SERVER plus its own appEnv", "tests/e2e/mixed.spec.ts", compliant.replace("quiet", 'appEnv: "x", quiet'), /mixed\.spec\.ts.*appEnv/],
    ["options built outside the call", "scripts/lib/indirect.ts", "const o = { databaseUrl };\nawait startStandalone(o);", /indirect\.ts.*inline/],
    ["no import of ./e2e-server", "tests/e2e/noimport.spec.ts", "await startStandalone({ databaseUrl, ...CI_E2E_SERVER });", /noimport\.spec\.ts.*import/],
    ["the suite's database and email of its own (CLK-452)", "tests/e2e/second.spec.ts", compliant.replace("databaseUrl,", "databaseUrl: process.env.E2E_APP_DATABASE_URL,"), /second\.spec\.ts.*sharedDatabase/],
    ["the owner's database URL (CLK-85)", "tests/e2e/owner.spec.ts", `${compliant.replace("databaseUrl,", "databaseUrl: db.url,")}`, /owner\.spec\.ts.*database owner/],
    ["launchStandalone, which skips the port claim", "scripts/lib/launcher.ts", "launchStandalone({ databaseUrl }, 3300);", /launcher\.ts.*launchStandalone/],
    ["the standalone script spawned directly", "tests/e2e/raw.spec.ts", 'spawn("node", [STANDALONE_SERVER]);', /raw\.spec\.ts.*without startStandalone/],
    ["the standalone path spawned directly", "tests/e2e/path.spec.ts", 'spawn("node", [join(root, ".next", "standalone", "server.js")]);', /path\.spec\.ts.*without startStandalone/],
    ["the standalone path in a shell command", "tests/e2e/shell.spec.ts", 'execSync("node .next/standalone/server.js");', /shell\.spec\.ts.*without startStandalone/],
  ])("fails a caller with %s, naming the file", (_name, file, text, message) => {
    const problems = e2eServerProblems([{ file, text }]);
    expect(problems.filter((p) => message.test(p))).not.toEqual([]);
    expect(problems.every((p) => p.startsWith(`${file}:`))).toBe(true);
  });

  it("does not scan the module that defines startStandalone", () => {
    const own = "export async function startStandalone(opts) {\n  launchStandalone(opts, port);\n}\nexport const STANDALONE_SERVER = join(a, 'standalone');";
    expect(e2eServerProblems([{ file: "scripts/lib/server.ts", text: own }])).toEqual([]);
  });
});
