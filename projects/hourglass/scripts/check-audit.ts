// pnpm run audit: the `audit` stage of `pnpm pipeline ci`, right after migrations (CLK-249). One uncached
// `pnpm audit --json` judged by scripts/lib/audit.ts. AUDIT_JSON=<file> judges a fixture instead (tests; refused in CI).
// `pnpm audit` without `run` is pnpm's own command, not this check.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { auditProblems } from "./lib/audit";
import { PROJECT_ROOT, maskSecrets } from "./lib/env";

function fail(message: string): never {
  console.error(maskSecrets(`audit: ${message}`));
  process.exit(1);
}

function readReport(): string {
  const fixture = process.env.AUDIT_JSON;
  if (fixture) {
    if (process.env.CI) fail("AUDIT_JSON is set in CI. It is for tests: unset it so the registry is asked.");
    console.log(`audit: judging ${fixture} (AUDIT_JSON), not the registry`);
    return readFileSync(fixture, "utf8");
  }
  // --audit-level=info: a configured level can't hide advisories. The exit code says nothing here, the JSON does.
  const run = spawnSync("pnpm", ["audit", "--json", "--audit-level=info"], {
    cwd: PROJECT_ROOT, encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024,
  });
  if (run.error) fail(`pnpm audit did not finish, so nothing was checked: ${run.error.message}`);
  return run.stdout;
}

const { problems, notes } = auditProblems(readReport(), readFileSync(join(PROJECT_ROOT, "audit-allow.json"), "utf8"), new Date());
for (const note of notes) console.log(maskSecrets(`audit: note: ${note}`));
if (problems.length) fail(`${problems.join("\n")}\nTriage: docs/operations.md, "Dependency advisories".`);
console.log("audit ok");
