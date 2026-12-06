import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { composeGuardReason } from "./compose-guard";

const F = "-f infra/docker-compose.yml";
const ABS = "-f /Users/x/repo/projects/hourglass/infra/docker-compose.yml -f /Users/x/repo/projects/hourglass/infra/docker-compose.app-dev.yml";
const HOURGLASS = "/Users/x/repo/projects/hourglass";

describe("compose-guard: refused (would recreate, stop or remove db-prod)", () => {
  it.each([
    [`docker compose ${F} up -d`, HOURGLASS],
    [`docker compose ${ABS} up --detach`, "/tmp"],
    [`docker compose ${F} --profile app up -d`, HOURGLASS],
    ["docker compose up -d", `${HOURGLASS}/infra`],
    ["docker-compose up -d", `${HOURGLASS}/infra`],
    [`docker compose -p clockify ${F} up -d db-prod`, HOURGLASS],
    [`docker compose ${F} up -d app-prod`, HOURGLASS],
    [`docker compose ${F} create`, HOURGLASS],
    [`docker compose ${F} down`, HOURGLASS],
    [`docker compose ${F} restart`, HOURGLASS],
    [`docker compose ${F} stop db-prod`, HOURGLASS],
    [`docker compose ${F} rm -f -s db-prod`, HOURGLASS],
    [`cd infra && docker compose ${F} up -d --wait`, HOURGLASS],
    [`pnpm typecheck; docker compose ${F} up -d`, HOURGLASS],
    ["docker rm -f clockify-db-prod-1", "/tmp"],
    ["docker update --memory 1g clockify-db-prod-1", "/tmp"],
    ["docker restart clockify-db-prod-1", "/tmp"],
    [`cd ${HOURGLASS}/infra && docker compose up -d`, "/tmp"],
    ["cd infra && docker compose up -d", HOURGLASS],
    ["(cd infra && docker compose up -d)", HOURGLASS],
    ["cd projects/hourglass/infra; docker-compose up -d", "/Users/x/repo"],
    ["cd infra && docker compose -f docker-compose.yml -f docker-compose.app-dev.yml up -d", HOURGLASS],
    [`docker compose --project-directory ${HOURGLASS}/infra up -d`, "/tmp"],
    ["docker container rm -f clockify-db-prod-1", "/tmp"],
    ["docker container stop clockify-db-prod-1", "/tmp"],
    ["docker container update --memory 1g clockify-db-prod-1", "/tmp"],
    [`docker compose ${F} run db-prod`, HOURGLASS],
    [`docker compose ${F} run --rm -e PGPASSWORD db-prod psql`, HOURGLASS],
    ["cd infra && docker compose run -d db-prod", HOURGLASS],
    [`docker compose ${F} --profile app run --rm app-prod node -v`, HOURGLASS],
    ["docker stop $(docker ps -q --filter name=db-prod)", "/tmp"],
    ["docker rm -f `docker ps -q --filter name=clockify-db-prod`", "/tmp"],
    ["docker ps -q --filter name=db-prod | xargs docker stop", "/tmp"],
    [`docker container kill $(docker compose ${F} ps -q db-prod)`, HOURGLASS],
  ])("%s (cwd %s)", (cmd, cwd) => {
    expect(composeGuardReason(cmd, cwd)).toMatch(/^compose-guard \(CLK-68\)/);
  });
});

describe("compose-guard: allowed", () => {
  it.each([
    [`docker compose ${F} up -d --no-deps db-test`, HOURGLASS],
    [`docker compose ${ABS} --profile app-dev up --detach --no-deps --wait --wait-timeout 120 app-dev`, HOURGLASS],
    [`docker compose ${F} --profile app up -d --no-deps app-prod`, HOURGLASS],
    [`docker compose ${F} up -d db-dev`, HOURGLASS],
    [`docker compose ${F} ps`, HOURGLASS],
    [`docker compose ${F} logs db-prod`, HOURGLASS],
    [`docker compose ${F} exec db-prod sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`, HOURGLASS],
    [`docker compose ${F} config --format json`, HOURGLASS],
    ["docker compose -p hgci-123 -f tests/integration/fixtures/db-reconcile.compose.yml down -v", HOURGLASS],
    ["docker compose up -d", "/Users/x/other-project"],
    ["docker update --memory 2g --memory-swap 4g clockify-db-test-1", "/tmp"],
    ["docker inspect clockify-db-prod-1", "/tmp"],
    ["docker stats --no-stream clockify-db-prod-1", "/tmp"],
    ["pnpm run pipeline deploy", HOURGLASS],
    ["cd infra && docker compose up -d --no-deps app-dev", HOURGLASS],
    ["cd /tmp && docker compose up -d", HOURGLASS],
    ["docker container stop clockify-db-test-1", "/tmp"],
    [`docker compose ${F} --profile app run --rm --no-deps app-prod node -v`, HOURGLASS],
    [`docker compose ${F} run --rm db-test-tools`, HOURGLASS],
    ["docker stop $(docker ps -q --filter label=hourglass.role=oom-probe)", "/tmp"],
  ])("%s (cwd %s)", (cmd, cwd) => {
    expect(composeGuardReason(cmd, cwd)).toBeNull();
  });
});

describe("compose-guard as a PreToolUse hook", () => {
  const hook = (input: object) =>
    spawnSync(process.execPath, [join(import.meta.dirname, "compose-guard.ts")], { input: JSON.stringify(input), encoding: "utf8" });

  it("denies a plain `docker compose up -d` with the hook's JSON decision", () => {
    const r = hook({ tool_name: "Bash", tool_input: { command: `docker compose ${F} up -d` }, cwd: HOURGLASS });
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } };
    expect(out.hookSpecificOutput.permissionDecision).toBe("deny");
    expect(out.hookSpecificOutput.permissionDecisionReason).toContain("db-prod");
  });

  it("prints nothing for an allowed command or another tool", () => {
    expect(hook({ tool_name: "Bash", tool_input: { command: `docker compose ${F} ps` }, cwd: HOURGLASS }).stdout).toBe("");
    expect(hook({ tool_name: "Read", tool_input: { file_path: "x" } }).stdout).toBe("");
  });
});
