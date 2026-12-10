// A throwaway git repo that mirrors the real layout (git root above the workspace root, committed lockfile, bare origin,
// HEAD == origin/main, clean tree) with the REAL pnpm-workspace.yaml and pipeline scripts, but a stub instead of
// scripts/pipeline.ts. On that tip pnpm's own change detection finds nothing "affected", which is the CLK-109 failure.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PROJECT_ROOT = join(import.meta.dirname, "../../..");
const STUB_PREFIX = "tsx scripts/pipeline.ts";

export type CleanMainTip = {
  /** `<tmp>/repo/projects/hourglass`: cwd of every pnpm call. */
  dir: string;
  /** `<tmp>/marker.txt`, outside `<tmp>/repo` so writing it never dirties the tree. */
  marker: string;
  /** Lines the stub appended; [] when the file does not exist. */
  markerLines(): string[];
  /** Drops untracked files and any commit made on top of origin/main, so a mutating test can leave the fixture reusable. */
  restoreCleanMainTip(): void;
  cleanup(): void;
};

const STUB = `import { appendFileSync } from "node:fs";
const args = process.argv.slice(2).join(" ");
appendFileSync(process.env.PIPELINE_STUB_MARKER, args + "\\n");
console.log("STUB-PIPELINE " + args);
process.exit(Number(process.env.PIPELINE_STUB_EXIT ?? 0));
`;

function sh(cmd: string, args: string[], cwd: string): string {
  return execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).toString().trim();
}

function stubbedPackageJson(): string {
  const real = JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")) as {
    name: string;
    packageManager: string;
    scripts: Record<string, string>;
  };
  const scripts: Record<string, string> = {};
  for (const [name, body] of Object.entries(real.scripts)) {
    if (name !== "pipeline" && !name.startsWith("pipeline:")) continue;
    if (!body.startsWith(STUB_PREFIX)) throw new Error(`package script "${name}" does not start with "${STUB_PREFIX}": ${body}`);
    scripts[name] = `node stub.mjs${body.slice(STUB_PREFIX.length)}`;
  }
  return JSON.stringify({ name: real.name, private: true, packageManager: real.packageManager, scripts }, null, 2);
}

export async function makeCleanMainTip(): Promise<CleanMainTip> {
  const tmp = mkdtempSync(join(tmpdir(), "hourglass-pipeline-fixture-"));
  const repo = join(tmp, "repo");
  const dir = join(repo, "projects", "hourglass");
  mkdirSync(dir, { recursive: true });
  const marker = join(tmp, "marker.txt");
  const fx: CleanMainTip = {
    dir,
    marker,
    markerLines: () => (existsSync(marker) ? readFileSync(marker, "utf8").split("\n").filter(Boolean) : []),
    restoreCleanMainTip: () => {
      sh("git", ["reset", "-q", "--hard", "origin/main"], repo);
      sh("git", ["clean", "-qfd"], repo);
    },
    cleanup: () => rmSync(tmp, { recursive: true, force: true }),
  };
  try {
    writeFileSync(join(dir, "pnpm-workspace.yaml"), readFileSync(join(PROJECT_ROOT, "pnpm-workspace.yaml")));
    writeFileSync(join(dir, "package.json"), stubbedPackageJson());
    writeFileSync(join(dir, "stub.mjs"), STUB);
    writeFileSync(join(dir, ".gitignore"), "node_modules\n");
    const git = (...args: string[]) => sh("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", ...args], repo);
    git("init", "-q", "-b", "main");
    execFileSync("pnpm", ["install"], {
      cwd: dir,
      stdio: "ignore",
      env: { ...process.env, pnpm_config_cache_dir: join(tmp, "cache") },
    });
    git("add", "-A");
    git("commit", "-q", "-m", "fixture");
    git("init", "-q", "--bare", "-b", "main", join(tmp, "origin.git"));
    git("remote", "add", "origin", join(tmp, "origin.git"));
    git("push", "-q", "-u", "origin", "main");
    git("fetch", "-q", "origin");
    assertCleanMainTip(fx);
    return fx;
  } catch (err) {
    fx.cleanup();
    throw err;
  }
}

/** Throws unless the tree is clean (untracked files included) and HEAD == origin/main. */
export function assertCleanMainTip(fx: CleanMainTip): void {
  const repo = join(fx.dir, "../..");
  const dirty = sh("git", ["status", "--porcelain", "--untracked-files=all"], repo);
  if (dirty) throw new Error(`fixture tree is not clean:\n${dirty}`);
  const head = sh("git", ["rev-parse", "HEAD"], repo);
  const main = sh("git", ["rev-parse", "origin/main"], repo);
  if (head !== main) throw new Error(`fixture HEAD ${head} is not origin/main ${main}`);
}

/** Asserts a clean main tip, then runs `pnpm <argv>` in the project dir against the stub. */
export async function runPipeline(fx: CleanMainTip, argv: string[], opts: { exit?: number } = {}): Promise<{ code: number; output: string }> {
  assertCleanMainTip(fx);
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", argv, {
      cwd: fx.dir,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        PIPELINE_STUB_MARKER: fx.marker,
        PIPELINE_STUB_EXIT: String(opts.exit ?? 0),
        pnpm_config_cache_dir: join(fx.dir, "../../../cache"),
        NO_COLOR: "1",
      },
    });
    let output = "";
    child.stdout.on("data", (c: Buffer) => (output += c.toString()));
    child.stderr.on("data", (c: Buffer) => (output += c.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });
}
