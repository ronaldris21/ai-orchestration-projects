// A deploy stopped at any phase, or failing its smoke, must end with the old image serving, the lock free, nothing
// still running, and a non-zero exit. The real deploy steps (fixtures/standin-deploy.ts) run against a stand-in this
// test owns: a throwaway `app-ci-<runid>` container on a free 33xx port with a throwaway ci_* database on the testing
// server. It never touches app-test (:3100, the shared testing env QA uses), app-prod, db-test's main DB or db-prod.
// The container is removed on exit or signal. Needs Docker and an existing hourglass image to start from.
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerCleanup } from "../../scripts/lib/cleanup";
import { type ThrowawayDb, createMigratedThrowawayDb } from "../../scripts/lib/db";
import { envUrl, testingDbUrl, testingDbUrlInNetwork, withSql } from "../../scripts/lib/deploy/database";
import { type AppTarget, NETWORK, assertStandalone, runningImage, shaOfImage, swapApp, waitHealthy } from "../../scripts/lib/deploy/docker";
import { lastLines } from "../../scripts/lib/cd/exec";
import { type Lock, acquireLock } from "../../scripts/lib/lock";
import { type PortClaim, claimPort } from "../../scripts/lib/ports";
import { HOST, pidAlive } from "../../scripts/lib/proc";
import { mutatesWithoutService, namesProd } from "../unit/helpers/docker-policy";
import { holdDeployTestsLock } from "./helpers/deploy-tests-lock";
import { previousImage } from "./helpers/previous-image";

const docker = (...args: string[]) => spawnSync("docker", args, { encoding: "utf8" });
const head12 = execFileSync("git", ["rev-parse", "--short=12", "HEAD"]).toString().trim();
// Production's running image is always an earlier commit of the one being deployed, so start from one of those.
const images = new Set((docker("images", "hourglass", "--format", "{{.Tag}}").stdout ?? "").split("\n").filter((t) => /^[0-9a-f]{12}$/.test(t)));
const prev = previousImage(images, execFileSync("git", ["rev-list", "HEAD"]).toString().split("\n"));
const ready = docker("info").status === 0 && prev !== "";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// With only other branches' images in the cache the suite below would skip, and CI would stay green without it.
it.runIf([...images].some((tag) => tag !== head12))("an image of an earlier commit exists for the stand-in deploy to start from", () => {
  expect(prev, "build one: docker build an earlier commit of HEAD as hourglass:<sha12>").not.toBe("");
});

type Run = { child: ChildProcess; out: () => string; exit: Promise<number | null> };

describe.skipIf(!ready)("deploy stopped or failing at each phase (throwaway app-ci stand-in, never app-test/app-prod)", () => {
  let db: ThrowawayDb;
  let dir: string;
  let app: AppTarget & { kind: "standalone" };
  let unregister = () => {};
  let lockName = "";
  let testsLock: Lock | undefined;
  let portClaim: PortClaim | undefined;
  const removeContainer = () => void docker("rm", "--force", app.name);

  beforeAll(async () => {
    testsLock = await holdDeployTestsLock();
    lockName = `deploy-test-${process.pid}-${randomBytes(3).toString("hex")}`;
    // Leftover stand-ins of crashed runs: removed when the test process that created them (the pid in `app-ci-<pid>-<hex>`)
    // is gone. The owner-pid label is no use here: swapApp stamps it with the short-lived deploy child, which is dead after
    // every case, so a parallel run's sweep would delete this run's live stand-in.
    for (const line of (docker("ps", "--all", "--filter", "label=hourglass.role=ci-standin", "--format", "{{.Names}}").stdout ?? "").split("\n")) {
      const name = line.trim();
      const owner = /^app-ci-(\d+)-/.exec(name)?.[1];
      if (owner && !pidAlive(Number(owner))) docker("rm", "--force", name);
    }
    db = await createMigratedThrowawayDb("ci");
    dir = mkdtempSync(join(tmpdir(), "hourglass-phases-"));
    portClaim = await claimPort();
    const port = portClaim.port;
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
    await portClaim?.release();
    await db?.drop();
    rmSync(dir, { recursive: true, force: true });
  });

  function spawnDeploy(mode: "testing" | "production" | "full", env: Record<string, string>) {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", join(process.cwd(), "tests/integration/fixtures/standin-deploy.ts"), db.name, join(dir, "backups"), join(dir, "deploys.tsv"), app.name, String(app.port), mode, lockName],
      { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOURGLASS_CI_AUTH_SECRET: app.authSecret, ...env } },
    );
    let out = "";
    child.stdout?.on("data", (c: Buffer) => (out += c.toString()));
    child.stderr?.on("data", (c: Buffer) => (out += c.toString()));
    const exit = new Promise<number | null>((r) => child.once("exit", (code, sig) => r(code ?? (sig ? 128 : null))));
    return { child, out: () => out, exit };
  }

  async function start(phase: string, seconds: number, mode: "production" | "full" = "production"): Promise<Run> {
    const run = spawnDeploy(mode, { HOURGLASS_DEPLOY_SLOW_PHASE: phase, HOURGLASS_DEPLOY_SLOW_S: String(seconds) });
    const end = Date.now() + 540_000; // the first case to need the image may build it (slow under load)
    while (!run.out().includes(`holding ${phase}`)) {
      if (run.child.exitCode !== null) {
        throw new Error(`${run.child.exitCode === 75 ? `private lock ${lockName} was held (a leak)` : "stand-in deploy ended"} before reaching ${phase}:\n${run.out()}`);
      }
      if (Date.now() > end) throw new Error(`never reached ${phase}:\n${run.out()}`);
      await sleep(100);
    }
    return run;
  }

  async function killLockConnection(pid: number) {
    const sql = postgres(envUrl("testing"), { max: 1, onnotice: () => {} });
    try {
      await sql`select pg_terminate_backend(pid) from pg_stat_activity where application_name = ${`hglock ${lockName} pid=${pid}@${HOST}`.slice(0, 63)}`;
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
    const lock = await acquireLock(lockName);
    await lock.release();
    const last = readFileSync(join(dir, "deploys.tsv"), "utf8").trim().split("\n").at(-1) ?? "";
    expect(last).toContain("\tfailed\t");
    expect(last).toContain(reason);
  }

  for (const phase of ["build", "backup", "rehearsal", "swap", "smoke"]) {
    it(`SIGTERM during ${phase}`, async () => {
      const run = await start(phase, 60);
      run.child.kill("SIGTERM");
      await expectOnPrevious(await run.exit, run.out(), "interrupted during");
      if (phase === "swap" || phase === "smoke") expect(run.out()).toContain(`swapped ${app.name} back to hourglass:${prev}`);
      else expect(run.out()).not.toContain(`swapping ${app.name}`);
    }, 600_000);
  }

  it("SIGTERM during migrate: the migration finishes, the swap never starts, the old container keeps serving", async () => {
    const run = await start("migrate", 6);
    run.child.kill("SIGTERM");
    await sleep(300);
    run.child.kill("SIGTERM"); // a second signal only logs
    await expectOnPrevious(await run.exit, run.out(), "interrupted during prod");
    expect(run.out()).toContain("received again");
    expect(run.out()).toContain(`${app.name} was never swapped`);
    expect(run.out()).not.toContain(`swapping ${app.name}`);
  }, 600_000);

  it("lock lost during migrate: no swap after it", async () => {
    const run = await start("migrate", 6);
    await killLockConnection(run.child.pid ?? 0);
    await expectOnPrevious(await run.exit, run.out(), "deploy lock lost during prod");
    expect(run.out()).not.toContain(`swapping ${app.name}`);
  }, 600_000);

  it("lock lost during the swap: swapped back", async () => {
    const run = await start("swap", 60);
    await killLockConnection(run.child.pid ?? 0);
    await expectOnPrevious(await run.exit, run.out(), "deploy lock lost during prod");
    expect(run.out()).toContain(`swapped ${app.name} back to hourglass:${prev}`);
  }, 600_000);

  const backupFiles = () => (existsSync(join(dir, "backups")) ? readdirSync(join(dir, "backups")).sort() : []);

  /** Nothing of a finished regression is left: no container owned by that deploy process, no ci_* database it created. */
  async function expectNoRegressionLeftovers(pid: number | undefined) {
    expect(docker("ps", "--all", "--quiet", "--filter", "label=hourglass.role=regression", "--filter", `label=hourglass.owner-pid=${pid}`).stdout.trim()).toBe("");
    const sql = postgres(envUrl("testing"), { max: 1, onnotice: () => {} });
    try {
      const rows = await sql`select datname from pg_database where datname like 'ci\\_%' and shobj_description(oid, 'pg_database') like ${`%"pid":${pid},%`}`;
      expect(rows.map((r) => r.datname)).toEqual([]);
    } finally {
      await sql.end();
    }
  }

  it("a failing regression stops the deploy before test and backup: both stay on the old image, the step is named, the failing spec is in the last lines", async () => {
    const backupsBefore = backupFiles();
    const run = spawnDeploy("full", { HOURGLASS_DEPLOY_BREAK_REGRESSION: "1", GH_TOKEN: "leak-canary" });
    const code = await run.exit;
    const out = run.out();
    expect(code, `private lock ${lockName} was held (a leak)`).not.toBe(75);
    await expectOnPrevious(code, out, "regression");
    expect(out).toContain("▶ regression");
    expect(out).toContain("regression failed");
    expect(out).not.toContain("▶ test");
    expect(out).not.toContain("▶ backup");
    expect(backupFiles()).toEqual(backupsBefore);
    expect(readFileSync(join(dir, "deploys.tsv"), "utf8").trim().split("\n").at(-1)).toContain("\tregression\t");
    expect(lastLines(out, 2)).toContain("health.spec.ts");
    await expectNoRegressionLeftovers(run.child.pid);
  }, 900_000);

  it("lock lost during the regression: the run ends, nothing was swapped, no backup, no container or database left", async () => {
    const backupsBefore = backupFiles();
    const run = await start("regression", 60, "full");
    await killLockConnection(run.child.pid ?? 0);
    await expectOnPrevious(await run.exit, run.out(), "deploy lock lost during regression");
    expect(run.out()).not.toContain("▶ backup");
    expect(backupFiles()).toEqual(backupsBefore);
    await expectNoRegressionLeftovers(run.child.pid);
  }, 600_000);

  for (const [when, marker] of [
    ["right after the regression starts (the container may still be starting)", "▶ regression"],
    ["while the suite is running", "e2e target:"],
  ] as const) {
    it(`a SIGTERM ${when} leaves no regression container, drops its database and never reaches the backup`, async () => {
      const run = spawnDeploy("full", { HOURGLASS_DEPLOY_REGRESSION_SPEC: "tests/e2e/tracker-list.spec.ts" });
      const end = Date.now() + 540_000;
      while (!run.out().includes(marker)) {
        if (run.child.exitCode !== null || Date.now() > end) throw new Error(`never reached ${marker}:\n${run.out()}`);
        await sleep(50);
      }
      run.child.kill("SIGTERM");
      const code = await run.exit;
      expect(code).not.toBe(0);
      await expect.poll(() => expectNoRegressionLeftovers(run.child.pid).then(() => true, () => false), { timeout: 30_000, interval: 250 }).toBe(true);
      expect(run.out()).not.toContain("▶ backup");
    }, 600_000);
  }

  it("the test step refuses a testing database URL with a query string before it migrates or swaps anything (a closed port, never production's)", async () => {
    const migrationRows = () => withSql(testingDbUrl(db.name), async (sql) => (await sql<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`)[0]?.n ?? -1);
    const before = await migrationRows();
    const run = spawnDeploy("testing", { HOURGLASS_STANDIN_TESTING_DB_QUERY: "?port=1" });
    const code = await run.exit;
    const out = run.out();
    expect(code).not.toBe(0);
    expect(out).toMatch(/refusing: .*query string/);
    expect(out).not.toContain(`swapping ${app.name}`);
    expect(out).not.toContain("▶ backup");
    expect(shaOfImage(await runningImage(app))).toBe(prev);
    expect(await migrationRows()).toBe(before);
  }, 600_000);

  it("tripwire for the standalone path (it never runs a compose up): no recorded docker call names production or acts on a whole compose project", async () => {
    const bin = mkdtempSync(join(tmpdir(), "hgci-docker-shim-"));
    const log = join(bin, "docker.log");
    const real = execFileSync("which", ["docker"]).toString().trim();
    writeFileSync(join(bin, "docker"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
    try {
      const run = spawnDeploy("production", { PATH: `${bin}:${process.env.PATH}` });
      const code = await run.exit;
      console.log(run.out());
      expect(code).toBe(0);
      const lines = readFileSync(log, "utf8").trim().split("\n");
      expect(lines.length).toBeGreaterThan(5);
      const argvs = lines.map((l) => l.split(" "));
      expect(argvs.filter((a) => namesProd(a.filter((t) => t !== NETWORK))).map((a) => a.join(" "))).toEqual([]); // the stand-in joins the compose network to reach db-test
      expect(mutatesWithoutService(argvs)).toEqual([]);
      expect(lines.filter((l) => /(^|\s)compose\s/.test(l) && /(^|\s)up(\s|$)/.test(l) && !/--no-deps/.test(l))).toEqual([]);
    } finally {
      rmSync(bin, { recursive: true, force: true });
      await swapApp(app, prev, "  stand-in: ");
      await waitHealthy(app.url, prev, 60_000);
    }
  }, 900_000);

  for (const mode of ["testing", "production"] as const) {
    it(`a failed smoke in the ${mode} step ends on the previous image`, async () => {
      const run = spawnDeploy(mode, { HOURGLASS_DEPLOY_BREAK_SMOKE: "1" });
      const code = await run.exit;
      expect(code, `private lock ${lockName} was held (a leak)`).not.toBe(75);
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
