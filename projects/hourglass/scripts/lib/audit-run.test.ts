import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { askControl, checkAudit } from "./audit-run";
import { PROJECT_ROOT } from "./env";

const NOW = new Date("2026-12-24T12:00:00Z");
const GHSA = "GHSA-aaaa-bbbb-cccc";
const root = mkdtempSync(join(tmpdir(), "audit-test-"));
const servers: Server[] = [];
afterEach(() => void vi.unstubAllEnvs());
afterAll(() => {
  for (const server of servers) server.close();
  rmSync(root, { recursive: true, force: true });
});

const advisory = (ghsa: string) => ({
  id: 1, url: `https://github.com/advisories/${ghsa}`, title: "planted", severity: "high", vulnerable_versions: "<2.0.0", cwe: ["CWE-1"],
});
const KNOWN = { "planted-package": [advisory(GHSA)], minimist: [advisory("GHSA-xvch-5gv4-984h")] };

/** The registry's bulk advisory endpoint: `reply` gets the package names asked about. */
async function registry(reply: (asked: string[]) => [status: number, body: object]) {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const [status, answer] = reply(Object.keys(JSON.parse(body || "{}")));
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
    });
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
}
const known = (asked: string[]) => Object.fromEntries(Object.entries(KNOWN).filter(([name]) => asked.includes(name)));

const write = (dir: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
};

/** A project whose one dependency is optional (so `optional: false` would drop it) and has a high advisory. */
const PROJECT = {
  "package.json": JSON.stringify({ name: "planted", private: true, packageManager: "pnpm@12.26.0", optionalDependencies: { "planted-package": "1.0.0" } }),
  // The first document records pnpm itself; without it pnpm resolves itself from the registry before auditing.
  "pnpm-lock.yaml": `---
${readFileSync(join(PROJECT_ROOT, "pnpm-lock.yaml"), "utf8").split(/^---$/m)[1]!.trim()}

---
lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    optionalDependencies:
      planted-package:
        specifier: 1.0.0
        version: 1.0.0

packages:

  planted-package@1.0.0:
    resolution: {integrity: sha512-z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg/SpIdNs6c5H0NE8XYXysP+DGNKHfuwvY7kxvUdBeoGlODJ6+SfaPg==}

snapshots:

  planted-package@1.0.0:
    optional: true
`,
  "audit-allow.json": "[]",
};

const HOOK = `module.exports = { hooks: { updateConfig: (config) => ({ ...config, auditConfig: { ignoreGhsas: ["${GHSA}"] } }) } };\n`;
const workspace = (settings: string) => ({ "pnpm-workspace.yaml": `packages: []\n${settings}\n` });
const userConfig = (settings: string) => ({ "config/pnpm/config.yaml": `${settings}\n` });

type Plant = { project?: Record<string, string>; user?: (dir: string) => Record<string, string>; env?: (user: string) => Record<string, string> };

const BYPASSES: [string, Plant][] = [
  ["nothing planted", {}],
  ["audit.ignore in the workspace file", { project: workspace(`audit:\n  ignore:\n    - ${GHSA}`) }],
  ["auditConfig in the workspace file", { project: workspace(`auditConfig:\n  ignoreGhsas:\n    - ${GHSA}`) }],
  ["PNPM_CONFIG_AUDIT_CONFIG", { env: () => ({ PNPM_CONFIG_AUDIT_CONFIG: `{"ignoreGhsas":["${GHSA}"]}` }) }],
  ["optional: false in the workspace file", { project: workspace("optional: false") }],
  ["optional: false in the user-level config", { user: () => userConfig("optional: false") }],
  ["PNPM_CONFIG_OPTIONAL=false", { env: () => ({ PNPM_CONFIG_OPTIONAL: "false" }) }],
  ["a pnpmfile hook in the project", { project: { ".pnpmfile.cjs": HOOK } }],
  ["globalPnpmfile in the user-level config", { user: (dir) => ({ "hook.cjs": HOOK, ...userConfig(`globalPnpmfile: ${join(dir, "hook.cjs")}`) }) }],
  ["PNPM_CONFIG_PNPMFILE", { user: () => ({ "hook.cjs": HOOK }), env: (user) => ({ PNPM_CONFIG_PNPMFILE: join(user, "hook.cjs") }) }],
  ["PNPM_CONFIG_GLOBAL_PNPMFILE", { user: () => ({ "hook.cjs": HOOK }), env: (user) => ({ PNPM_CONFIG_GLOBAL_PNPMFILE: join(user, "hook.cjs") }) }],
  ["a project .npmrc", { project: { ".npmrc": "optional=false\nregistry=http://127.0.0.1:9/\n" } }],
  ["a user .npmrc", { user: () => ({ ".npmrc": "optional=false\nregistry=http://127.0.0.1:9/\n" }) }],
  ["PNPM_CONFIG_REGISTRY", { env: () => ({ PNPM_CONFIG_REGISTRY: "http://127.0.0.1:9/" }) }],
];

describe("no ambient setting hides a high advisory (CLK-249)", () => {
  let url: string;
  beforeAll(async () => (url = await registry((asked) => [200, known(asked)])));

  it.each(BYPASSES)("reports the planted high with %s", async (_name, plant) => {
    const project = mkdtempSync(join(root, "project-"));
    const user = mkdtempSync(join(root, "user-"));
    write(project, { ...PROJECT, ...plant.project });
    write(user, plant.user?.(user) ?? {});
    vi.stubEnv("HOME", user);
    vi.stubEnv("XDG_CONFIG_HOME", join(user, "config"));
    for (const [key, value] of Object.entries(plant.env?.(user) ?? {})) vi.stubEnv(key, value);

    const { problems } = await checkAudit(project, url, NOW, { fetchRetries: 0 });
    expect(problems.join("\n")).toContain(`high planted-package@1.0.0 (runtime) https://github.com/advisories/${GHSA}`);
  }, 60_000);

  it("removes its temporary folder", async () => {
    const project = mkdtempSync(join(root, "project-"));
    const temp = mkdtempSync(join(root, "temp-"));
    write(project, PROJECT);
    vi.stubEnv("TMPDIR", temp);
    await checkAudit(project, url, NOW);
    expect(readdirSync(temp)).toEqual([]);
  }, 60_000);
});

describe("the registry has to answer", () => {
  const clean = () => {
    const project = mkdtempSync(join(root, "project-"));
    write(project, PROJECT);
    return project;
  };
  /** Knows only the control package, so the project itself is clean. */
  const controlOnly = (asked: string[]) => (asked.includes("minimist") ? known(asked) : {});

  it("passes a clean project on a registry that names the known advisory", async () => {
    const url = await registry((asked) => [200, controlOnly(asked)]);
    expect((await checkAudit(clean(), url, NOW)).problems).toEqual([]);
  }, 60_000);

  it("fails when the registry answers 200 {} to everything", async () => {
    const url = await registry(() => [200, {}]);
    expect((await checkAudit(clean(), url, NOW)).problems.join("\n")).toContain("nothing was checked");
  }, 60_000);

  it("fails with the reason when the registry is unreachable", async () => {
    const problems = (await checkAudit(clean(), "http://127.0.0.1:9/", NOW, { fetchRetries: 0 })).problems.join("\n");
    expect(problems).toContain("127.0.0.1:9");
    expect(problems).toContain("nothing was checked");
  }, 60_000);

  it("asks the control question a second time after a failure", async () => {
    let asked = 0;
    const url = await registry((names) => (++asked === 1 ? [503, {}] : [200, known(names)]));
    expect(await askControl(url)).toEqual([]);
    expect(asked).toBe(2);
  });

  it("gives up after two tries and names the HTTP status", async () => {
    let asked = 0;
    const url = await registry(() => (asked++, [429, { error: "slow down" }]));
    expect((await askControl(url)).join("\n")).toContain("HTTP 429");
    expect(asked).toBe(2);
  });

  it("names the cause when the control question can't be sent", async () => {
    const url = await registry(() => [200, {}]);
    await new Promise((done) => servers.at(-1)!.close(done));
    expect((await askControl(url)).join("\n")).toContain("ECONNREFUSED");
  });
});
