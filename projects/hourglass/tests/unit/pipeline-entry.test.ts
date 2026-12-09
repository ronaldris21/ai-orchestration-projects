// Enforces class `pipeline-silent-noop` (CLK-109): `pnpm pipeline <name>` is pnpm 12's built-in runner, which runs only the
// projects "affected" since `pipelineBase`. On a clean checkout where HEAD == origin/main nothing is affected, so it printed
// "Nothing to run" and exited 0 without running a deploy. These tests run the real pnpm on such a tip against a stub task.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CleanMainTip, makeCleanMainTip, runPipeline } from "./support/pipeline-fixture";

const root = join(import.meta.dirname, "../..");
const workspaceYaml = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
const packageScripts = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;

const PIPELINE_BASE = "refs/hourglass/no merge base";
const PREFIX = "tsx scripts/pipeline.ts";
const SLOW = 30_000;
const CACHE_REPLAY_NAME = "deploy";

const pipelineBase = () => /^pipelineBase:\s*"([^"]*)"/m.exec(workspaceYaml)?.[1];

/** `pipelines:` entries of the real yaml: name -> package script name. */
function pipelines(): Record<string, string> {
  const block = /^pipelines:\n((?:[ \t]+.*\n?)+)/m.exec(workspaceYaml)?.[1] ?? "";
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/^[ \t]+"?([\w:-]+)"?:\s*\["([^"]+)"\]/gm)) out[m[1]] = m[2];
  return out;
}

const argsOf = (script: string) => packageScripts[script].slice(PREFIX.length).trim();

/** One fixture for the T1d guards and T2(b); each test leaves it clean. Built next to the T1 fixture in its beforeAll. */
let guardTip: Promise<CleanMainTip> | undefined;
const sharedGuardTip = () => (guardTip ??= makeCleanMainTip());
afterAll(async () => (await guardTip)?.cleanup(), SLOW);

describe("a named pipeline always runs its script on a clean main tip", () => {
  let fx: CleanMainTip;
  beforeAll(async () => {
    [fx] = await Promise.all([makeCleanMainTip(), sharedGuardTip()]);
  }, SLOW);
  afterAll(() => fx?.cleanup(), SLOW);

  it("reads the real pipelines: block", () => {
    expect(Object.keys(pipelines()).length).toBeGreaterThanOrEqual(10);
  });

  const expectRan = async (name: string, runNo: number, before: number) => {
    const { code, output } = await runPipeline(fx, ["pipeline", name]);
    expect(output).not.toContain("Nothing to run");
    expect(output).toContain(`[WARN] Cannot resolve the merge base of HEAD and ${pipelineBase()}`);
    expect(code, output).toBe(0);
    const lines = fx.markerLines();
    expect(lines.length, output).toBe(before + runNo);
    expect(lines.at(-1)).toBe(argsOf(pipelines()[name]));
  };

  it.each(Object.keys(pipelines()))(
    "T1: pnpm pipeline %s runs the stub (not skipped)",
    async (name) => {
      await expectRan(name, 1, fx.markerLines().length);
    },
    SLOW,
  );

  it(
    `T1 cache replay: pnpm pipeline ${CACHE_REPLAY_NAME} runs the stub again on a second call (not served from cache)`,
    async () => {
      const before = fx.markerLines().length;
      await expectRan(CACHE_REPLAY_NAME, 1, before);
      await expectRan(CACHE_REPLAY_NAME, 2, before);
    },
    SLOW,
  );

  it("T1b: pnpm run pipeline deploy --env testing reaches the stub", async () => {
    const { code, output } = await runPipeline(fx, ["run", "pipeline", "deploy", "--env", "testing"]);
    expect(code, output).toBe(0);
    expect(fx.markerLines().at(-1)).toBe("deploy --env testing");
  }, SLOW);

  it("T1c: a failing task is loud: exit 3 and exit 75 both reach the caller as exit 1", async () => {
    for (const exit of [3, 75]) {
      const before = fx.markerLines().length;
      const { code, output } = await runPipeline(fx, ["pipeline", "status"], { exit });
      expect(code, output).toBe(1);
      expect(fx.markerLines().length).toBe(before + 1);
    }
  }, SLOW);

  it("T4: pnpm pipeline ci leaves the stub's `ci` line (a skipped ci is never green)", async () => {
    const { code, output } = await runPipeline(fx, ["pipeline", "ci"]);
    expect(code, output).toBe(0);
    expect(fx.markerLines().at(-1)).toBe("ci");
  }, SLOW);
});

describe("T1d: the fixture refuses to run on a tree that would hide a regression", () => {
  it("a stray untracked file makes runPipeline throw and the stub never runs", async () => {
    const fx = await sharedGuardTip();
    try {
      writeFileSync(join(fx.dir, "stray.txt"), "x");
      await expect(runPipeline(fx, ["pipeline", "status"])).rejects.toThrow(/not clean/);
      expect(fx.markerLines()).toEqual([]);
    } finally {
      fx.restoreCleanMainTip();
    }
  }, SLOW);

  it("a HEAD that left origin/main makes runPipeline throw", async () => {
    const fx = await sharedGuardTip();
    try {
      const repo = join(fx.dir, "../..");
      execFileSync("git", ["-c", "user.name=f", "-c", "user.email=f@example.invalid", "commit", "-q", "--allow-empty", "-m", "ahead"], { cwd: repo });
      await expect(runPipeline(fx, ["pipeline", "status"])).rejects.toThrow(/is not origin\/main/);
      expect(fx.markerLines()).toEqual([]);
    } finally {
      fx.restoreCleanMainTip();
    }
  }, SLOW);
});

describe("T2: the pnpm-workspace.yaml guard", () => {
  const git = (cwd: string, args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8" });

  it("pins the exact pipelineBase value, so any edit is a conscious test change", () => {
    expect(pipelineBase()).toBe(PIPELINE_BASE);
  });

  it("(a) the value is not a legal ref name, so no branch, tag or update-ref can create it", () => {
    expect(git(root, ["check-ref-format", pipelineBase() ?? "refs/valid"]).status).not.toBe(0);
  });

  it("(b) the value is not a revision either, in a repo that has HEAD, origin/main, dev, testing, main and a tag", async () => {
    const fx = await sharedGuardTip();
    const repo = join(fx.dir, "../..");
    for (const b of ["dev", "testing"]) git(repo, ["branch", b]);
    git(repo, ["tag", "v1"]);
    expect(git(repo, ["rev-parse", "--verify", "--quiet", "dev"]).status).toBe(0);
    expect(git(repo, ["rev-parse", "--verify", "--quiet", "v1"]).status).toBe(0);
    expect(git(repo, ["rev-parse", "--verify", "--quiet", pipelineBase() ?? "HEAD"]).status).not.toBe(0);
  }, SLOW);

  it("(c) the value does not resolve in the real checkout", () => {
    expect(git(root, ["rev-parse", "--verify", "--quiet", pipelineBase() ?? "HEAD"]).status).not.toBe(0);
  });

  it("has no tasks: key (a cached task could replay a deploy)", () => {
    expect(workspaceYaml).not.toMatch(/^tasks:/m);
  });

  it("every pipelines: entry points at a pipeline:* script that runs scripts/pipeline.ts, and none is orphaned", () => {
    const mapped = Object.entries(pipelines());
    const scripts = Object.keys(packageScripts).filter((s) => s.startsWith("pipeline:"));
    expect(mapped.map(([, s]) => s).sort()).toEqual(scripts.sort());
    for (const [, s] of mapped) expect(packageScripts[s].startsWith(PREFIX)).toBe(true);
    for (const [name, s] of mapped) expect(s).toBe(`pipeline:${name}`);
  });

  it("T4 static: writeRecord is called only inside ciRun() (the body of the ci command, CLK-92) in scripts/pipeline.ts", () => {
    const src = readFileSync(join(root, "scripts/pipeline.ts"), "utf8");
    const start = src.indexOf("async function ciRun()");
    const end = src.indexOf("async function runCi(");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const calls = [...src.matchAll(/\bwriteRecord\(/g)].map((m) => m.index ?? -1);
    expect(calls.length).toBeGreaterThan(0);
    for (const at of calls) expect(at > start && at < end).toBe(true);
  });
});
