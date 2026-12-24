// Makes the throwaway `.env.testing` of one GitHub-hosted runner job and moves the Postgres service off its public
// bootstrap password (CLK-251). Run with plain `node`, before `pnpm install` output is trusted: built-ins only.
// The workflow log is public, so the value is masked before anything else sees it and no error carries it.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";

export type RunnerEnvDeps = {
  env: Readonly<Record<string, string | undefined>>;
  /** The project folder that gets `.env.testing`. */
  dir: string;
  randomHex: () => string;
  print: (line: string) => void;
  setPassword: (container: string, sql: string) => void;
};

const DB_USER = "hourglass_test";
const DB_NAME = "hourglass_test";

export function createRunnerEnv(deps: RunnerEnvDeps): void {
  if (deps.env.GITHUB_ACTIONS !== "true" || deps.env.RUNNER_ENVIRONMENT !== "github-hosted") {
    throw new Error("refusing to run: only a GitHub-hosted runner gets a generated .env.testing");
  }
  const container = deps.env.DB_CONTAINER;
  if (!container) throw new Error("DB_CONTAINER is empty: pass the id of the Postgres service container");

  const password = deps.randomHex();
  deps.print(`::add-mask::${password}`);
  const url = `postgres://${DB_USER}:${password}@127.0.0.1:54322/${DB_NAME}`;
  writeFileSync(join(deps.dir, ".env.testing"), `DATABASE_URL=${url}\n`, { flag: "wx", mode: 0o600 });
  try {
    deps.setPassword(container, `alter role ${DB_USER} password '${password}';\n`);
  } catch {
    // The cause is dropped on purpose: psql and execFileSync both can repeat the statement.
    throw new Error("could not replace the bootstrap password of the Postgres service");
  }
}

function setPasswordWithDocker(container: string, sql: string): void {
  // The statement goes on stdin, never in argv. psql's own output is discarded: it quotes a failing statement.
  execFileSync("docker", ["exec", "-i", container, "psql", "-U", DB_USER, "-d", DB_NAME, "-v", "ON_ERROR_STOP=1", "-q"], {
    input: sql,
    stdio: ["pipe", "ignore", "ignore"],
  });
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) throw new Error("usage: node runner-env.ts <project folder>");
  createRunnerEnv({
    env: process.env,
    dir: resolve(dir),
    randomHex: () => randomBytes(24).toString("hex"),
    // Synchronous, so the mask line is out before anything that follows.
    print: (line) => writeSync(1, `${line}\n`),
    setPassword: setPasswordWithDocker,
  });
}
