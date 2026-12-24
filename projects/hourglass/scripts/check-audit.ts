// pnpm run audit: the `audit` stage of `pnpm pipeline ci`, right after migrations (CLK-249). One uncached
// `pnpm audit --json` judged by scripts/lib/audit.ts, then one question to the registry about a known advisory.
// AUDIT_JSON=<file> judges a fixture instead and asks no registry (tests; refused in CI).
// `pnpm audit` without `run` is pnpm's own command, not this check.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTROL, auditProblems, controlProblems, ignoreSettingProblems } from "./lib/audit";
import { PROJECT_ROOT, maskSecrets } from "./lib/env";

const TRIAGE = 'Triage: docs/operations.md, "Dependency advisories".';

function fail(message: string): never {
  console.error(maskSecrets(`audit: ${message}`));
  process.exit(1);
}

const read = (file: string) => (existsSync(join(PROJECT_ROOT, file)) ? readFileSync(join(PROJECT_ROOT, file), "utf8") : "");

/** The exit code says nothing here (`pnpm audit` exits 1 on any advisory), the output does. */
function pnpm(...args: string[]): string {
  const run = spawnSync("pnpm", args, { cwd: PROJECT_ROOT, encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
  if (run.error) fail(`pnpm ${args[0]} did not finish, so nothing was checked: ${run.error.message}`);
  return run.stdout;
}

/** Refuses pnpm's own ignore settings and returns the registry pnpm resolved. */
function registryOfCheckedConfig(): string {
  const effective = pnpm("config", "list", "--json");
  const problems = ignoreSettingProblems({
    workspace: read("pnpm-workspace.yaml"),
    manifest: read("package.json"),
    npmrc: read(".npmrc"),
    env: Object.keys(process.env),
    effective,
  });
  if (problems.length) fail(`${problems.join("\n")}\n${TRIAGE}`);
  return (JSON.parse(effective) as { registry: string }).registry;
}

function readReport(fixture: string | undefined): string {
  // --audit-level=info: a level from outside the project can't hide advisories either.
  if (!fixture) return pnpm("audit", "--json", "--audit-level=info");
  if (process.env.CI) fail("AUDIT_JSON is set in CI. It is for tests: unset it so the registry is asked.");
  console.log(`audit: judging ${fixture} (AUDIT_JSON), not the registry`);
  return readFileSync(fixture, "utf8");
}

async function askControl(registry: string): Promise<string> {
  try {
    const res = await fetch(new URL("-/npm/v1/security/advisories/bulk", registry.replace(/\/?$/, "/")), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(CONTROL), signal: AbortSignal.timeout(30_000),
    });
    return await res.text();
  } catch (err) {
    return (err as Error).message;
  }
}

const registry = registryOfCheckedConfig();
const fixture = process.env.AUDIT_JSON;
const { problems, notes } = auditProblems(readReport(fixture), read("audit-allow.json"), new Date());
for (const note of notes) console.log(maskSecrets(`audit: note: ${note}`));
if (!fixture && !problems.length) problems.push(...controlProblems(await askControl(registry)));
if (problems.length) fail(`${problems.join("\n")}\n${TRIAGE}`);
console.log("audit ok");
