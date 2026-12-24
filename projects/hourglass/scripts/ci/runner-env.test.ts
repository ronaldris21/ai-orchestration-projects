import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRunnerEnv, type RunnerEnvDeps } from "./runner-env";

const VALUE = "0123456789abcdef".repeat(3);
const HOSTED = { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted", DB_CONTAINER: "container-1" };

let dir: string;
let events: string[];
let passwordCalls: { container: string; sql: string }[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "runner-env-"));
  events = [];
  passwordCalls = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function deps(env: RunnerEnvDeps["env"], over: Partial<RunnerEnvDeps> = {}): RunnerEnvDeps {
  return {
    env,
    dir,
    randomHex: () => VALUE,
    print: (line) => events.push(`print ${line}`),
    setPassword: (container, sql) => {
      events.push(`setPassword after ${readdirSync(dir).join(",")}`);
      passwordCalls.push({ container, sql });
    },
    ...over,
  };
}

const thrownBy = (fn: () => void): Error => {
  try {
    fn();
  } catch (err) {
    return err as Error;
  }
  throw new Error("nothing was thrown");
};

describe("outside a GitHub-hosted runner", () => {
  it.each([
    ["GITHUB_ACTIONS is unset", { ...HOSTED, GITHUB_ACTIONS: undefined }],
    ["the runner is self-hosted", { ...HOSTED, RUNNER_ENVIRONMENT: "self-hosted" }],
    ["RUNNER_ENVIRONMENT is unset", { ...HOSTED, RUNNER_ENVIRONMENT: undefined }],
  ])("refuses when %s: no file, no output, no password change", (_name, env) => {
    expect(() => createRunnerEnv(deps(env))).toThrow(/only a GitHub-hosted runner/);
    expect(readdirSync(dir)).toEqual([]);
    expect(events).toEqual([]);
  });

  it("refuses without the service container id", () => {
    expect(() => createRunnerEnv(deps({ ...HOSTED, DB_CONTAINER: "" }))).toThrow(/DB_CONTAINER/);
    expect(readdirSync(dir)).toEqual([]);
    expect(events).toEqual([]);
  });
});

describe("on a GitHub-hosted runner", () => {
  it("refuses an existing file: its content stays and the password is not changed", () => {
    const file = join(dir, ".env.testing");
    writeFileSync(file, "DATABASE_URL=already-here\n");
    const err = thrownBy(() => createRunnerEnv(deps(HOSTED)));
    expect(err.message).toMatch(/EEXIST/);
    expect(err.message).not.toContain(VALUE);
    expect(readFileSync(file, "utf8")).toBe("DATABASE_URL=already-here\n");
    expect(passwordCalls).toEqual([]);
  });

  it("masks first, then creates an owner-only file with DATABASE_URL alone, then changes the password", () => {
    createRunnerEnv(deps(HOSTED));
    const file = join(dir, ".env.testing");
    expect(events).toEqual([`print ::add-mask::${VALUE}`, "setPassword after .env.testing"]);
    expect(parseEnv(readFileSync(file, "utf8"))).toEqual({ DATABASE_URL: `postgres://hourglass_test:${VALUE}@127.0.0.1:54322/hourglass_test` });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(passwordCalls).toEqual([{ container: "container-1", sql: `alter role hourglass_test password '${VALUE}';\n` }]);
  });

  it("keeps the value out of the error when the password change fails", () => {
    const failing = deps(HOSTED, {
      setPassword: (_container, sql) => {
        throw new Error(`psql failed on: ${sql}`);
      },
    });
    const err = thrownBy(() => createRunnerEnv(failing));
    expect(err.message).toMatch(/bootstrap password/);
    expect(`${err.message} ${err.stack} ${String(err.cause)}`).not.toContain(VALUE);
  });
});
