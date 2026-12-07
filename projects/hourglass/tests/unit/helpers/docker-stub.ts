import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { StubConfig } from "../fixtures/docker-stub-cli";

export type StubCall = { argv: string[]; env: Record<string, string>; verdict: "ALLOWED" | "REFUSED"; reason?: string };

const STUB = fileURLToPath(new URL("../fixtures/docker-stub-cli.ts", import.meta.url));
const dbId = (n: number) => (0xdb000000 + n).toString(16).padStart(64, "0");

/** `node --import <tsx loader>` with absolute paths: the stub's PATH is only /usr/bin:/bin, where a bare `node` is not found. */
export function tsxCommand(): { cmd: string; args: string[] } {
  const tsx = dirname(createRequire(import.meta.url).resolve("tsx/package.json"));
  return { cmd: process.execPath, args: ["--import", pathToFileURL(join(tsx, "dist", "loader.mjs")).href] };
}

const runner = () => {
  const { cmd, args } = tsxCommand();
  return [cmd, ...args].map((a) => `'${a}'`).join(" ");
};

/**
 * Writes a `docker` (the recording stub) and a refuse-all `docker-compose` into `<dir>/bin`, plus the stub's config and
 * its state (the databases' fake IDs and memory settings, the stand-in app with no container yet).
 */
export function installDockerStub(dir: string, cfg: StubConfig): { binDir: string; logFile: string; stateFile: string } {
  const binDir = join(dir, "bin");
  const logFile = join(dir, "docker.log");
  const stateFile = join(dir, "state.json");
  const configFile = join(dir, "config.json");
  mkdirSync(binDir, { recursive: true });
  const paths = [binDir, logFile, stateFile, configFile, STUB, process.execPath];
  if (paths.some((p) => p.includes("'"))) throw new Error("a path contains a single quote");
  const dbs = Object.fromEntries(cfg.liveServices.map((s, i) => [s, { id: dbId(i + 1), memory: 0, swap: 0, reservation: 0 }]));
  const state = {
    apps: Object.fromEntries(cfg.services.map((s) => [s, { id: null, image: null, seq: 0 }])),
    dbs,
    issued: Object.fromEntries(Object.entries(dbs).map(([s, d]) => [d.id, s])),
  };
  writeFileSync(logFile, "");
  writeFileSync(stateFile, JSON.stringify(state));
  writeFileSync(configFile, JSON.stringify({ ...cfg, statePath: stateFile, logPath: logFile }));
  writeFileSync(join(binDir, "docker"), `#!/bin/sh\nexec ${runner()} '${STUB}' '${configFile}' "$@"\n`);
  writeFileSync(join(binDir, "docker-compose"), "#!/bin/sh\necho 'REFUSED: docker-compose is not available to tests' >&2\nexit 97\n");
  chmodSync(join(binDir, "docker"), 0o755);
  chmodSync(join(binDir, "docker-compose"), 0o755);
  return { binDir, logFile, stateFile };
}

export function readStubLog(logFile: string): StubCall[] {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as StubCall);
}
