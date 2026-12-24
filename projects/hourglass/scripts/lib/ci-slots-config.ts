// How many CI slots a run may use, and how many vitest workers each gets (CLK-92). vitest.config.ts imports this file
// (as `.js`, which Vite resolves to this `.ts`) on every vitest start, so it imports no other repo file: Vite prints a
// config-loader warning on every run for a config whose import graph holds extensionless imports.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_CI_SLOTS = 16;
export const DEFAULT_CI_SLOTS = 1;

const PROJECT_DIR = fileURLToPath(new URL("../..", import.meta.url));

export function parseCiSlots(raw: unknown, source: string): number {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > MAX_CI_SLOTS) {
    throw new Error(`${source}: ciSlots must be an integer from 1 to ${MAX_CI_SLOTS}, got ${JSON.stringify(raw)}`);
  }
  return raw;
}

/** The valve file lives in the main checkout's project folder, shared by every worktree and gitignored. */
function defaultValvePath(): string | null {
  try {
    const [commonDir, prefix] = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-prefix"], { cwd: PROJECT_DIR, stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .split("\n");
    return join(dirname(commonDir ?? ""), (prefix ?? "").replace(/\/$/, ""), ".ai-setup", ".state", "ci-slots");
  } catch {
    return null;
  }
}

function readFileOrThrow(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    throw new Error(`${path}: cannot read: ${(err as Error).message}`);
  }
}

/** N: the gitignored valve file in the main checkout, else this worktree's `ciSlots`, else 1. A bad source throws. */
export function readCiSlots(o: { valvePath?: string; configPath?: string } = {}): number {
  const valve = o.valvePath ?? defaultValvePath();
  if (valve && existsSync(valve)) {
    const text = readFileOrThrow(valve).trim();
    return parseCiSlots(/^\d+$/.test(text) ? Number(text) : text, valve);
  }
  const configPath = o.configPath ?? join(PROJECT_DIR, ".ai-setup", "config.json");
  let config: { ciSlots?: unknown };
  try {
    config = JSON.parse(readFileOrThrow(configPath)) as { ciSlots?: unknown };
  } catch (err) {
    throw new Error(err instanceof SyntaxError ? `${configPath}: not valid JSON` : (err as Error).message);
  }
  if (config.ciSlots !== undefined) return parseCiSlots(config.ciSlots, configPath);
  return DEFAULT_CI_SLOTS;
}

/** Vitest workers outside `pnpm pipeline ci`: many agent sessions share this machine (CLK-243). */
export const LOCAL_WORKERS = 2;

/**
 * Vitest workers for one run. `CI_WORKERS` (1 to the core count) wins. Under `pnpm pipeline ci`, which sets `CI=1`:
 * cores - 1 at N = 1 (vitest's own default), a share of the cores otherwise, never below 2. Else LOCAL_WORKERS.
 */
export function ciWorkers(
  cores: number = availableParallelism(),
  slots: number = readCiSlots(),
  env: Record<string, string | undefined> = process.env,
): number {
  const override = env.CI_WORKERS;
  if (override) {
    if (!/^[1-9]\d*$/.test(override) || Number(override) > cores) {
      throw new Error(`CI_WORKERS must be an integer from 1 to ${cores}, got ${JSON.stringify(override)}`);
    }
    return Number(override);
  }
  if (!env.CI || /^(0|false)$/i.test(env.CI)) return LOCAL_WORKERS;
  return Math.max(2, Math.min(cores - 1, Math.floor(cores / slots)));
}
