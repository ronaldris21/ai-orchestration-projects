// A deploy stopped at any phase, or failing its smoke, must end with the old image serving, the lock free, nothing
// still running, and a non-zero exit. The real deploy steps (fixtures/standin-deploy.ts) run against a stand-in this
// test owns: a throwaway `app-ci-<runid>` container on a free 33xx port with a throwaway ci_* database on the testing
// server. It never touches app-test (:3100, the shared testing env QA uses), app-prod, db-test's main DB or db-prod.
// The container is removed on exit or signal. Needs Docker and an existing hourglass image to start from.
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerCleanup } from "../../scripts/lib/cleanup";
import { type ThrowawayDb, createMigratedThrowawayDb } from "../../scripts/lib/db";
import { envUrl, testingDbUrlInNetwork } from "../../scripts/lib/deploy/database";
import { type AppTarget, assertStandalone, runningImage, shaOfImage, swapApp, waitHealthy } from "../../scripts/lib/deploy/docker";
import { type Lock, acquireLock } from "../../scripts/lib/lock";
import { holdDeployTestsLock } from "./helpers/deploy-tests-lock";
import { HOST, pidAlive } from "../../scripts/lib/proc";

const docker = (...args: string[]) => spawnSync("docker", args, { encoding: "utf8" });
const head12 = execFileSync("git", ["rev-parse", "--short=12", "HEAD"]).toString().trim();
// Start from the newest other image, so the deploy has a "previous" to keep or swap back to.
const prev =
  (docker("images", "hourglass", "--format", "{{.Tag}}").stdout ?? "")
    .split("\n")
    .find((t) => /^[0-9a-f]{12}$/.test(t) && t !== head12) ?? "";
const ready = docker("info").status === 0 && prev !== "";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  for (let i = 0; i < 50; i++) {
    const port = 3300 + Math.floor(Math.random() * 100);
    const ok = await new Promise<boolean>((resolve) => {
      const srv = createServer().once("error", () => resolve(false));
      srv.listen(port, "127.0.0.1", () => srv.close(() => resolve(true)));
    });
    if (ok && docker("ps", "--filter", `publish=${port}`, "--quiet").stdout.trim() === "") return port;
  }
  throw new Error("no free port in 3300–3399");
}

type Run = { child: ChildProcess; out: () => string; exit: Promise<number | null> };

describe.skipIf(!ready)("deploy stopped or failing at each phase (throwaway app-ci stand-in, never app-test/app-prod)", () => {
  let db: ThrowawayDb;
  let dir: string;
  let app: AppTarget & { kind: "standalone" };
  let unregister = () => {};
  let testsLock: Lock | undefined;
  const removeContainer = () => void docker("rm", "--force", app.name);

  beforeAll(async () => {
    testsLock = await holdDeployTestsLock();
    // Leftover stand-ins of crashed runs: removed when their owner process is gone.
    for (const line of (docker("ps", "--all", "--filter", "label=hourglass.role=ci-standin", "--format", '{{.Names}} {{.Label "hourglass.owner-pid"}}').stdout ?? "").split("\n")) {
      const [name, pid] = line.trim().split(" ");
      if (name && !pidAlive(Number(pid))) docker("rm", "--force", name);
    }
    db = await createMigratedThrowawayDb("ci");
    dir = mkdtempSync(join(tmpdir(), "hourglass-phases-"));
    const port = await freePort();
    app = {
      kind: "standalone",
      name: `app-ci-${process.pid}-${randomBytes(3).toString("hex")}`,
      port,
      url: `http://127.0.0.1:${port}`,
      env: "ci-standin",
      databaseUrlInNetwork: testingDbUrlInNetwork(db.name),
      authSecret: randomBytes(32).toString("hex"),
    };
    // Guard: the stand-in can never be a shared environment.
    expect(app.name).not.toMatch(/app-(test|prod)/);
    assertStandalone(app);
    expect(() => assertStandalone({ ...app, name: "app-test" })).toThrow(/refusing/);
    expect(() => assertStandalone({ ...app, name: "app-prod" })).toThrow(/refusing/);
    unregister = registerCleanup(removeContainer);
    await swapApp(app, prev, "  stand-in: ");
    await waitHealthy(app.url, prev, 60_000);
  }, 1_700_000);

  afterAll(async () => {
    await testsLock?.release();
    if (app) removeContainer();
    unregister();
    await db?.drop();
    rmSync(dir, { recursive: true, force: true });
  });

  function spawnDeploy(mode: "testing" | "production", env: Record<string, string>) {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", join(process.cwd(), "tests/integration/fixtures/standin-deploy.ts"), db.name, join(dir, "backups"), join(dir, "deploys.tsv"), app.name, String(app.port), mode],
      { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOURGLASS_CI_AUTH_SECRET: app.authSecret, ...env } },
    );
    let out = "";
    child.stdout?.on("data", (c: Buffer) => (out += c.toString()));
    child.stderr?.on("data", (c: Buffer) => (out += c.toString()));
    const exit = new Promise<number | null>((r) => child.once("exit", (code, sig) => r(code ?? (sig ? 128 : null))));
    return { child, out: () => out, exit };
  }

  async function start(phase: string, seconds: number): Promise<Run | "busy"> {
    const run = spawnDeploy("production", { HOURGLASS_DEPLOY_SLOW_PHASE: phase, HOURGLASS_DEPLOY_SLOW_S: String(seconds) });
    const end = Date.now() + 540_000; // the first case to need the image may build it (slow under load)
    while (!run.out().includes(`holding ${phase}`)) {
      if (run.child.exitCode !== null) {
        if (run.child.exitCode === 75) return "busy";
        throw new Error(`stand-in deploy ended before reaching ${phase}:\n${run.out()}`);
      }
      if (Date.now() > end) throw new Error(`never reached ${phase}:\n${run.out()}`);
      await sleep(100);
    }
    return run;
  }

  async function killLockConnection(pid: number) {
    const sql = postgres(envUrl("testing"), { max: 1, onnotice: () => {} });
    try {
      await sql`select pg_terminate_backend(pid) from pg_stat_activity where application_name = ${`hglock deploy pid=${pid}@${HOST}`.slice(0, 63)}`;
    } finally {
      await sql.end();
    }
  }

  /** Old image serving (and still so a while later: no late swap), lock free, a failed record with the reason. */
  async function expectOnPrevious(code: number | null, out: string, reason: string) {
    console.log(out);
    expect(code).not.toBe(0);
    expect(shaOfImage(await runningImage(app))).toBe(prev);
    await waitHealthy(app.url, prev, 30_000);
    await sleep(8000);
    expect(shaOfImage(await runningImage(app))).toBe(prev);
    await waitHealthy(app.url, prev, 5_000);
    const lock = await acquireLock("deploy");
    await lock.release();
    const last = readFileSync(join(dir, "deploys.tsv"), "utf8").trim().split("\n").at(-1) ?? "";
    expect(last).toContain("\tfailed\t");
    expect(last).toContain(reason);
  }

  for (const phase of ["build", "backup", "rehearsal", "swap", "smoke"]) {
    it(`SIGTERM during ${phase}`, async (ctx) => {
      const run = await start(phase, 60);
      if (run === "busy") return ctx.skip();
      run.child.kill("SIGTERM");
      await expectOnPrevious(await run.exit, run.out(), "interrupted during");
      if (phase === "swap" || phase === "smoke") expect(run.out()).toContain(`swapped ${app.name} back to hourglass:${prev}`);
      else expect(run.out()).not.toContain(`swapping ${app.name}`);
    }, 600_000);
  }

  it("SIGTERM during migrate: the migration finishes, the swap never starts, the old container keeps serving", async (ctx) => {
    const run = await start("migrate", 6);
    if (run === "busy") return ctx.skip();
    run.child.kill("SIGTERM");
    await sleep(300);
    run.child.kill("SIGTERM"); // a second signal only logs
    await expectOnPrevious(await run.exit, run.out(), "interrupted during prod");
    expect(run.out()).toContain("received again");
    expect(run.out()).toContain(`${app.name} was never swapped`);
    expect(run.out()).not.toContain(`swapping ${app.name}`);
  }, 600_000);

  it("lock lost during migrate: no swap after it", async (ctx) => {
    const run = await start("migrate", 6);
    if (run === "busy") return ctx.skip();
    await killLockConnection(run.child.pid ?? 0);
    await expectOnPrevious(await run.exit, run.out(), "deploy lock lost during prod");
    expect(run.out()).not.toContain(`swapping ${app.name}`);
  }, 600_000);

  it("lock lost during the swap: swapped back", async (ctx) => {
    const run = await start("swap", 60);
    if (run === "busy") return ctx.skip();
    await killLockConnection(run.child.pid ?? 0);
    await expectOnPrevious(await run.exit, run.out(), "deploy lock lost during prod");
    expect(run.out()).toContain(`swapped ${app.name} back to hourglass:${prev}`);
  }, 600_000);

  for (const mode of ["testing", "production"] as const) {
    it(`a failed smoke in the ${mode} step ends on the previous image`, async (ctx) => {
      const run = spawnDeploy(mode, { HOURGLASS_DEPLOY_BREAK_SMOKE: "1" });
      const code = await run.exit;
      if (code === 75) return ctx.skip();
      await expectOnPrevious(code, run.out(), "\tfailed\t");
      expect(run.out()).toContain(`${mode === "testing" ? "test" : "prod"} failed`);
      expect(run.out()).toContain(`swapped ${app.name} back to hourglass:${prev}`);
    }, 600_000);
  }
});

it("the stand-in guard refuses the shared containers", () => {
  const base = { kind: "standalone" as const, port: 3350, url: "http://127.0.0.1:3350", env: "ci-standin", databaseUrlInNetwork: "", authSecret: "" };
  expect(() => assertStandalone({ ...base, name: "app-test" })).toThrow(/refusing/);
  expect(() => assertStandalone({ ...base, name: "app-prod" })).toThrow(/refusing/);
  expect(() => assertStandalone({ ...base, name: "app-ci-x-app-test" })).toThrow(/refusing/);
  expect(() => assertStandalone({ ...base, name: "app-ci-123", port: 3100 })).toThrow(/3300–3399/);
  expect(() => assertStandalone({ ...base, name: "app-ci-123" })).not.toThrow();
});
