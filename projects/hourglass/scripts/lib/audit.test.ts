import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { auditProblems } from "./audit";
import { PROJECT_ROOT } from "./env";

const NOW = new Date("2026-12-24T12:00:00Z");

type Severity = "info" | "low" | "moderate" | "high" | "critical";
const advisory = (severity: Severity, dev: boolean[] = [true], module_name = "left-pad") => ({
  github_advisory_id: "GHSA-aaaa-bbbb-cccc",
  module_name,
  severity,
  findings: dev.map((d) => ({ version: "1.0.0", dev: d })),
});
const metadata = { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 }, totalDependencies: 2 };
const report = (...advisories: ReturnType<typeof advisory>[]) =>
  JSON.stringify({ advisories: Object.fromEntries(advisories.entries()), metadata });
const entry = { ghsa: "GHSA-aaaa-bbbb-cccc", package: "left-pad", reason: "not reachable", ticket: "CLK-249", expires: "2027-01-31" };
const problems = (reportText: string, allow: unknown = []) => auditProblems(reportText, JSON.stringify(allow), NOW).problems;

describe("auditProblems: severity and reach", () => {
  it("passes an empty report", () => expect(problems(report())).toEqual([]));

  it.each(["high", "critical"] as const)("fails on a dev-only %s advisory and names it", (severity) => {
    const [problem] = problems(report(advisory(severity)));
    expect(problem).toContain("left-pad@1.0.0");
    expect(problem).toContain("GHSA-aaaa-bbbb-cccc");
    expect(problem).toContain(severity);
  });

  it("never lets the allow list clear a critical, and says it needs the owner", () => {
    const [problem] = problems(report(advisory("critical", [false])), [{ ...entry, expires: "2026-12-25" }]);
    expect(problem).toContain("needs the owner");
  });

  it("fails on a runtime moderate advisory, also when one of several paths is dev-only", () => {
    expect(problems(report(advisory("moderate", [false])))).toHaveLength(1);
    expect(problems(report(advisory("moderate", [true, false])))).toHaveLength(1);
  });

  it("passes dev-only moderate and runtime low advisories, and notes them", () => {
    const result = auditProblems(report(advisory("moderate"), advisory("low", [false])), "[]", NOW);
    expect(result.problems).toEqual([]);
    expect(result.notes).toHaveLength(2);
  });
});

describe("auditProblems: audit-allow.json", () => {
  const runtime = report(advisory("moderate", [false]));

  it("clears a runtime moderate advisory with a matching entry", () => expect(problems(runtime, [entry])).toEqual([]));

  it("needs both the GHSA id and the package to match", () => {
    expect(problems(runtime, [{ ...entry, package: "other" }])).toHaveLength(1);
    expect(problems(runtime, [{ ...entry, ghsa: "GHSA-dddd-eeee-ffff" }])).toHaveLength(1);
  });

  it.each(["ghsa", "package", "reason", "ticket", "expires"] as const)("rejects an entry without %s", (field) => {
    expect(problems(report(), [{ ...entry, [field]: undefined }]).join("\n")).toContain(field);
  });

  it("rejects an empty reason, an impossible date and an unknown field", () => {
    expect(problems(report(), [{ ...entry, reason: "  " }])).not.toEqual([]);
    expect(problems(report(), [{ ...entry, expires: "2027-02-30" }])).not.toEqual([]);
    expect(problems(report(), [{ ...entry, expiry: "2027-01-31" }])).not.toEqual([]);
  });

  it("fails an expired entry, even when no advisory needs it", () => {
    expect(problems(report(), [{ ...entry, expires: "2026-12-23" }]).join("\n")).toContain("expired");
    expect(problems(report(), [{ ...entry, expires: "2026-12-24" }])).toEqual([]);
  });

  it("fails an expiry more than 90 days out", () => {
    expect(problems(report(), [{ ...entry, expires: "2027-03-24" }])).toEqual([]);
    expect(problems(report(), [{ ...entry, expires: "2027-03-25" }]).join("\n")).toContain("90 days");
  });

  it.each([true, false])("clears a high (dev-only: %s) for at most 14 days", (dev) => {
    const high = report(advisory("high", [dev]));
    expect(problems(high, [{ ...entry, expires: "2027-01-07" }])).toEqual([]);
    expect(problems(high, [{ ...entry, expires: "2027-01-08" }]).join("\n")).toContain("14 days");
  });

  it("fails on a file that is not JSON", () => {
    expect(auditProblems(report(), "[", NOW).problems.join("\n")).toContain("audit-allow.json");
  });
});

describe("auditProblems: an audit that did not happen never passes", () => {
  it("reports the registry error", () => {
    const failed = JSON.stringify({ error: { code: "ERR_PNPM_AUDIT_BAD_RESPONSE", message: "Failed to request the audit endpoint" } });
    expect(problems(failed).join("\n")).toContain("Failed to request the audit endpoint");
  });

  const noCounts = JSON.stringify({ advisories: {} });
  const nothingAudited = JSON.stringify({ advisories: {}, metadata: { ...metadata, totalDependencies: 0 } });
  const unknownSeverity = report(advisory("severe" as Severity));

  it.each(["", "Service Unavailable", "{}", '{"advisories":[]}', noCounts, nothingAudited, unknownSeverity])("fails on %j", (text) => {
    expect(problems(text).join("\n")).toContain("nothing was checked");
  });
});

describe("the audit stage script", () => {
  const dir = mkdtempSync(join(tmpdir(), "audit-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const stage = (env: Record<string, string>) =>
    spawnSync(process.execPath, ["--import", "tsx", "scripts/check-audit.ts"], {
      cwd: PROJECT_ROOT, env: { ...process.env, CI: "", ...env }, encoding: "utf8", timeout: 60_000,
    });
  const fixture = (name: string, text: string) => {
    writeFileSync(join(dir, name), text);
    return join(dir, name);
  };

  it("exits 1 on a planted high advisory and 0 without it", () => {
    const planted = stage({ AUDIT_JSON: fixture("planted.json", report(advisory("high"))) });
    expect(planted.status).toBe(1);
    expect(planted.stderr).toContain("GHSA-aaaa-bbbb-cccc");
    expect(stage({ AUDIT_JSON: fixture("clean.json", report()) }).status).toBe(0);
  });

  it("refuses AUDIT_JSON in CI, so a fixture can't stand in for the registry", () => {
    const run = stage({ CI: "1", AUDIT_JSON: fixture("clean.json", report()) });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("AUDIT_JSON");
  });

  it("exits 1 with the reason when the registry is unreachable", () => {
    const run = stage({ PNPM_CONFIG_REGISTRY: "http://127.0.0.1:9/", PNPM_CONFIG_FETCH_RETRIES: "0" });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("127.0.0.1:9");
    expect(run.stderr).toContain("nothing was checked");
  });

  /** A local registry: `{}` to everything, except that a healthy one knows the control package's advisory. */
  async function againstRegistry(healthy: boolean) {
    const known = { minimist: [{ url: "https://github.com/advisories/GHSA-xvch-5gv4-984h", severity: "critical" }] };
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => res.end(JSON.stringify(healthy && body.startsWith('{"minimist"') ? known : {})));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number };
    try {
      return await new Promise<{ code: unknown; output: string }>((done) => {
        const env = { ...process.env, CI: "", PNPM_CONFIG_REGISTRY: `http://127.0.0.1:${port}/` };
        execFile(process.execPath, ["--import", "tsx", "scripts/check-audit.ts"], { cwd: PROJECT_ROOT, env, timeout: 60_000 }, (error, stdout, stderr) =>
          done({ code: error ? error.code : 0, output: stdout + stderr }),
        );
      });
    } finally {
      server.close();
    }
  }

  it("fails when the registry answers 200 {} to everything", async () => {
    const run = await againstRegistry(false);
    expect(run.code).toBe(1);
    expect(run.output).toContain("nothing was checked");
  });

  it("passes when the same registry can name a known advisory", async () => {
    expect(await againstRegistry(true)).toMatchObject({ code: 0 });
  });
});

describe("the audit stage refuses pnpm's own ignore settings", () => {
  const root = mkdtempSync(join(tmpdir(), "audit-ignore-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const { packageManager } = JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")) as { packageManager: string };
  const manifest = (extra: object = {}) => JSON.stringify({ type: "module", packageManager, ...extra });
  const ghsa = "GHSA-aaaa-bbbb-cccc";

  /** A copy of the stage in its own project folder, so settings can be planted without touching this one. */
  function stageIn(files: Record<string, string>, env: Record<string, string> = {}) {
    const project = mkdtempSync(join(root, "p-"));
    mkdirSync(join(project, "scripts", "lib"), { recursive: true });
    for (const file of ["scripts/check-audit.ts", "scripts/lib/audit.ts", "scripts/lib/env.ts"]) copyFileSync(join(PROJECT_ROOT, file), join(project, file));
    symlinkSync(join(PROJECT_ROOT, "node_modules"), join(project, "node_modules"));
    const all = { "package.json": manifest(), "pnpm-workspace.yaml": "packages: []\n", "audit-allow.json": "[]", "clean.json": report(), ...files };
    for (const [name, text] of Object.entries(all)) writeFileSync(join(project, name), text);
    return spawnSync(process.execPath, ["--import", "tsx", "scripts/check-audit.ts"], {
      cwd: project, env: { ...process.env, CI: "", AUDIT_JSON: "clean.json", ...env }, encoding: "utf8", timeout: 60_000,
    });
  }

  it("passes a project that has none", () => expect(stageIn({}).status).toBe(0));

  it.each([
    ["pnpm-workspace.yaml", `audit:\n  ignore:\n    - ${ghsa}\n`],
    ["pnpm-workspace.yaml", `auditConfig:\n  ignoreGhsas:\n    - ${ghsa}\n`],
    ["pnpm-workspace.yaml", "auditLevel: critical\n"],
    ["package.json", manifest({ pnpm: { auditConfig: { ignoreGhsas: [ghsa] } } })],
    ["package.json", manifest({ audit: { ignore: [ghsa] } })],
    [".npmrc", "audit-level=critical\n"],
    [".npmrc", `auditConfig.ignoreGhsas[]=${ghsa}\n`],
  ])("fails on a setting in %s: %j", (file, text) => {
    const run = stageIn({ [file]: text });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(`${file}: `);
  });

  it.each(["PNPM_CONFIG_AUDIT_CONFIG", "pnpm_config_audit_config", "PNPM_CONFIG_AUDIT", "npm_config_audit_level"])("fails when %s is set", (name) => {
    const run = stageIn({}, { [name]: `{"ignoreGhsas":["${ghsa}"]}` });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(name);
  });
});

describe("dependency floors (CLK-249)", () => {
  const read = (file: string) => readFileSync(join(PROJECT_ROOT, file), "utf8");
  const workspace = parse(read("pnpm-workspace.yaml")) as Record<string, unknown> & { overrides: Record<string, string> };
  const locked = (name: string) =>
    [...read("pnpm-lock.yaml").matchAll(new RegExp(`^  ${name}@(\\d+)\\.(\\d+)\\.(\\d+)`, "gm"))].map((m) => m.slice(1).map(Number));
  const atLeast = (version: number[], floor: number[]) => {
    const at = version.findIndex((part, i) => part !== floor[i]);
    return at === -1 || version[at]! > floor[at]!;
  };

  it("keeps the overrides that set the floors", () => {
    expect(workspace.overrides).toMatchObject({ vite: "^8.3.7", "@esbuild-kit/core-utils>esbuild": "^0.25.0" });
  });

  it.each([["vite", [8, 3, 7]], ["esbuild", [0, 25, 0]]] as const)("locks no %s below its floor", (name, floor) => {
    const versions = locked(name);
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) expect(atLeast(version, [...floor]), version.join(".")).toBe(true);
  });

  it("keeps audit-allow.json the only way to silence an advisory", () => {
    expect(workspace).not.toHaveProperty("audit");
    expect(workspace).not.toHaveProperty("auditConfig");
    expect(workspace).not.toHaveProperty("auditLevel");
  });
});
