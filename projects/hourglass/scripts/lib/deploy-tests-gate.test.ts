// CLK-246: the deploy gate. Fake dependencies only: nothing here starts a deploy, a slot or Docker.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CiRecord } from "./ci-record";
import { DEPLOY_STAGE } from "./deploy-test-paths";
import { DeployTestsFailed, ensureDeployTests, readCiRecords } from "./deploy-tests-gate";
import { PROJECT_ROOT } from "./env";

const TESTED = "a".repeat(40);
const RELEASE_MERGE = "b".repeat(40);
const TREE = "t".repeat(40);
const record = (over: Partial<CiRecord> = {}): CiRecord => ({
  sha: TESTED,
  endSha: TESTED,
  branch: "dev",
  clean: true,
  ok: true,
  tree: TREE,
  deployTests: "ran",
  deployTestsReason: "release run (CI_PRIORITY=release)",
  deployTestsBase: null,
  startedAt: new Date(0).toISOString(),
  finishedAt: new Date(1000).toISOString(),
  stages: [{ name: DEPLOY_STAGE, ok: true, seconds: 1 }],
  ...over,
});

/** Runs the gate for `deploySha`, whose tree is TREE; returns what it resolved and whether the chain ran. */
async function gate(records: CiRecord[], deploySha = TESTED, exit = 0) {
  const ran: string[] = [];
  const result = await ensureDeployTests(deploySha, {
    records: () => records,
    treeOf: () => TREE,
    run: async (logFile) => (ran.push(logFile), exit),
    log: () => {},
    logDir: "/logs",
  });
  return { result, ran };
}

describe("ensureDeployTests", () => {
  it("reuses a record of the same tree", async () => {
    expect(await gate([record()])).toEqual({ result: `record ${TESTED.slice(0, 12)}`, ran: [] });
  });

  it("reuses it for a `--merge` release commit: another commit ID, the same tree", async () => {
    expect((await gate([record()], RELEASE_MERGE)).ran).toEqual([]);
  });

  it.each<[string, Partial<CiRecord>]>([
    ["a record whose HEAD moved during its run", { endSha: RELEASE_MERGE }],
    ["another tree", { tree: "u".repeat(40) }],
    ["a skipped run", { deployTests: "skipped" }],
    ["a red run", { ok: false }],
    ["a dirty run", { clean: false }],
    ["no deploy stage", { stages: [{ name: "lint", ok: true, seconds: 1 }] }],
    ["a failed deploy stage", { stages: [{ name: DEPLOY_STAGE, ok: false, seconds: 1 }] }],
    ["a record from before CLK-246", { tree: undefined, deployTests: undefined, stages: undefined }],
  ])("runs the chain inline on %s", async (_what, over) => {
    const out = await gate([record(over)]);
    expect(out.result).toBe("ran inline");
    expect(out.ran).toHaveLength(1);
    expect(out.ran[0]).toMatch(/^\/logs\/.*-aaaaaaaaaaaa\.log$/);
  });

  it("rejects on a red inline run, naming the log", async () => {
    await expect(gate([], TESTED, 1)).rejects.toThrow(DeployTestsFailed);
    await expect(gate([], TESTED, 1)).rejects.toThrow(/log \/logs\/.*\.log/);
  });
});

describe("readCiRecords", () => {
  it("skips unreadable and foreign files, and reads nothing from a missing folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "clk246-records-"));
    writeFileSync(join(dir, "a.json"), JSON.stringify(record()));
    writeFileSync(join(dir, "b.json"), "{half");
    writeFileSync(join(dir, "c.json"), "null");
    writeFileSync(join(dir, "d.json.1.tmp"), JSON.stringify(record()));
    expect(readCiRecords(dir)).toHaveLength(1);
    expect(readCiRecords(join(dir, "nowhere"))).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("deploy-tests preflight", () => {
  let bin: string;
  beforeAll(() => (bin = mkdtempSync(join(tmpdir(), "clk246-docker-"))));
  afterAll(() => rmSync(bin, { recursive: true, force: true }));

  const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const earlier = () => execFileSync("git", ["rev-parse", "--short=12", "HEAD~1"], { cwd: PROJECT_ROOT, encoding: "utf8" }).trim();

  /** Runs the preflight with a fake `docker` whose `info` / `image inspect` fail on request and that lists `images`. */
  const preflight = (docker: { fail?: string; images?: string }) => {
    writeFileSync(join(bin, "docker"), `#!/bin/sh\n[ "$1" = "${docker.fail ?? "-"}" ] && exit 1\n[ "$1" = images ] && echo "${docker.images ?? ""}"\nexit 0\n`);
    chmodSync(join(bin, "docker"), 0o755);
    if (!existsSync(join(bin, "git"))) symlinkSync(git, join(bin, "git"));
    return spawnSync(process.execPath, ["--import", "tsx", "scripts/deploy-tests-preflight.ts"], { cwd: PROJECT_ROOT, encoding: "utf8", env: { ...process.env, PATH: bin } });
  };

  it.each([
    ["Docker does not answer", { fail: "info" }, "Docker is not running"],
    ["the port test's base image is missing", { fail: "image" }, "node:24-alpine"],
    ["no earlier commit has an image", { images: "0".repeat(12) }, "image of an earlier commit"],
  ])("fails when %s, instead of letting the tests skip as green", (_what, docker, why) => {
    const r = preflight({ images: earlier(), ...docker });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(why);
    expect(r.stderr).toContain("nothing would be proven");
  }, 30_000);

  it("passes when the tests have what they need", () => {
    expect(preflight({ images: earlier() }).status).toBe(0);
  }, 30_000);

  it("runs before vitest in the deploy stage", () => {
    const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts[DEPLOY_STAGE]).toMatch(/^tsx scripts\/deploy-tests-preflight\.ts && vitest run --project integration-deploy\b/);
  });
});

describe("a signalled run takes its CI child with it", () => {
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const waitFor = async (what: () => boolean) => {
    for (const end = Date.now() + 20_000; !what(); ) {
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  it("kills the group runLogged started before the parent exits", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clk246-group-"));
    const pidFile = join(dir, "pid");
    const script = join(dir, "parent.mts");
    writeFileSync(
      script,
      `import { runLogged } from ${JSON.stringify(join(PROJECT_ROOT, "scripts/lib/cd/exec.ts"))};
await runLogged("sh", ["-c", "echo $$ > ${pidFile}; exec sleep 60"], ${JSON.stringify(join(dir, "log"))}, { cwd: ${JSON.stringify(dir)}, env: process.env, group: true });
`,
    );
    const parent = spawn(process.execPath, ["--import", "tsx", script], { cwd: PROJECT_ROOT, stdio: "ignore" });
    const closed = new Promise((r) => parent.once("close", r));
    await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").endsWith("\n"));
    const pid = Number(readFileSync(pidFile, "utf8"));
    parent.kill("SIGTERM");
    await closed;
    await waitFor(() => !alive(pid));
    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it("is what the inline deploy tests and the nightly CI use", () => {
    for (const rel of ["scripts/lib/deploy-tests-gate.ts", "scripts/lib/nightly.ts"])
      expect(readFileSync(join(PROJECT_ROOT, rel), "utf8"), rel).toMatch(/runLogged\([^;]*group: true/);
  });
});

// The callers run at module level or take the real lock, so their wiring is checked on the source.
describe("the gate is wired in", () => {
  const source = (rel: string) => readFileSync(join(PROJECT_ROOT, rel), "utf8");
  const gatedBeforeLock = (code: string) => {
    const body = code.slice(code.indexOf("export async function deploy("), code.indexOf("async function deployLocked("));
    const gateAt = body.indexOf("await ensureDeployTests(");
    return gateAt > -1 && gateAt < body.indexOf("underDeployLock(");
  };

  it("deploy() runs the deploy tests before it takes the deploy lock", () => {
    const code = source("scripts/lib/deploy/pipeline.ts");
    expect(gatedBeforeLock(code)).toBe(true);
    expect(gatedBeforeLock(code.replace("await ensureDeployTests(", "await nothing("))).toBe(false);
  });

  // The inline deploy tests take minutes, and the owner may rotate the secret meanwhile (CLK-297's settings check).
  it("the production settings are checked before the deploy tests and again under the lock", () => {
    const code = source("scripts/lib/deploy/pipeline.ts");
    const body = (start: string, end: string) => code.slice(code.indexOf(start), code.indexOf(end));
    const deploy = body("export async function deploy(", "async function deployLocked(");
    const locked = body("async function deployLocked(", "export type ProdTarget");
    expect(body("function pinRelease(", "export async function deploy(")).toContain("productionSettingsRefusal()");
    expect(deploy.indexOf("pinRelease(opts)")).toBeGreaterThan(-1);
    expect(deploy.indexOf("pinRelease(opts)")).toBeLessThan(deploy.indexOf("await ensureDeployTests("));
    expect(locked.indexOf("pinRelease(opts)")).toBeGreaterThan(-1);
    expect(locked.indexOf("pinRelease(opts)")).toBeLessThan(locked.indexOf("runDeploy(lock"));
  });

  it("`pipeline ci` runs the stages of its own decision", () => {
    const code = source("scripts/pipeline.ts");
    expect(code).toContain('for (const stage of stagesFor(deploy.run ? "ran" : "skipped"))');
    expect(code).toContain('release: process.env.CI_PRIORITY === "release"');
    expect(code).not.toContain("CI_STAGES");
  });
});
