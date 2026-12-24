// pnpm run audit: the `audit` stage of `pnpm pipeline ci`, right after migrations (CLK-249). The rules are in
// scripts/lib/audit.ts, the isolated `pnpm audit` in scripts/lib/audit-run.ts.
// AUDIT_JSON=<file> judges a fixture instead and asks no registry (tests; refused in CI).
// `pnpm audit` without `run` is pnpm's own command, not this check.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { auditProblems } from "./lib/audit";
import { REGISTRY, checkAudit } from "./lib/audit-run";
import { PROJECT_ROOT, maskSecrets } from "./lib/env";

function fail(message: string): never {
  console.error(maskSecrets(`audit: ${message}`));
  process.exit(1);
}

function judgeFixture(file: string) {
  if (process.env.CI) fail("AUDIT_JSON is set in CI. It is for tests: unset it so the registry is asked.");
  console.log(`audit: judging ${file} (AUDIT_JSON), not the registry`);
  return auditProblems(readFileSync(file, "utf8"), readFileSync(join(PROJECT_ROOT, "audit-allow.json"), "utf8"), new Date());
}

const fixture = process.env.AUDIT_JSON;
const { problems, notes } = fixture ? judgeFixture(fixture) : await checkAudit(PROJECT_ROOT, REGISTRY, new Date());
for (const note of notes) console.log(maskSecrets(`audit: note: ${note}`));
if (problems.length) fail(`${problems.join("\n")}\nTriage: docs/operations.md, "Dependency advisories".`);
console.log("audit ok");
