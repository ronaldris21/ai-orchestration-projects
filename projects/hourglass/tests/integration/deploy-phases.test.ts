// A deploy stopped at any phase, or failing its smoke, must end with the old image serving, the lock free, nothing
// still running, and a non-zero exit. The real deploy steps (fixtures/standin-deploy.ts) run against a stand-in this
// test owns: a throwaway `app-ci-<runid>` container on a free 33xx port with a throwaway ci_* database on the testing
// server. It never touches app-test (:3100, the shared testing env QA uses), app-prod, db-test's main DB or db-prod.
// The container is removed on exit or signal. Needs Docker and an existing hourglass image to start from.
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerCleanup } from "../../scripts/lib/cleanup";
import { type ThrowawayDb, createMigratedThrowawayDb } from "../../scripts/lib/db";
import { envUrl, testingDbUrlInNetwork } from "../../scripts/lib/deploy/database";
import { type AppTarget, assertStandalone, runningImage, shaOfImage, swapApp, waitHealthy } from "../../scripts/lib/deploy/docker";
import { type Lock, acquireLock } from "../../scripts/lib/lock";
import { type PortClaim, claimPort } from "../../scripts/lib/ports";
import { HOST, pidAlive } from "../../scripts/lib/proc";
import { composeSettings } from "../../scripts/lib/deploy/db-container";
import { COMPOSE_FILE } from "../../scripts/lib/deploy/docker";
import { dbStandIns } from "./helpers/db-standin";
import { holdDeployTestsLock } from "./helpers/deploy-tests-lock";

const docker = (...args: string[]) => spawnSync("docker", args, { encoding: "utf8" });
const head12 = execFileSync("git", ["rev-parse", "--short=12", "HEAD"]).toString().trim();
// deploy-old-app-rehearsal builds (and later removes) an image of its planted-migration commit: never start from that one.
const isPlantedImage = (tag: string) => spawnSync("git", ["log", "-1", "--format=%s", tag], { encoding: "utf8" }).stdout.trim() === "test: planted migration";
// Start from the newest other image, so the deploy has a "previous" to keep or swap back to.
const prev =
  (docker("images", "hourglass", "--format", "{{.Tag}}").stdout ?? "")
    .split("\n")
    .find((t) => /^[0-9a-f]{12}$/.test(t) && t !== head12 && !isPlantedImage(t)) ?? "";
const ready = docker("info").status === 0 && prev !== "";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

  function spawnDeploy(mode: "testing" | "production", env: Record<string, string>) {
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

  async function start(phase: string, seconds: number): Promise<Run> {
    const run = spawnDeploy("production", { HOURGLASS_DEPLOY_SLOW_PHASE: phase, HOURGLASS_DEPLOY_SLOW_S: String(seconds) });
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

  /** Everything a recreate, `update`, `stop` or `rm` of a stand-in db-prod would change. */
  const inspectDb = (id: string) => {
    const [c] = JSON.parse(docker("inspect", id).stdout) as {
      Id: string;
      State: { Running: boolean; StartedAt: string };
      HostConfig: { OomScoreAdj: number; Memory: number; MemorySwap: number; MemoryReservation: number };
    }[];
    const h = c?.HostConfig;
    return { id: c?.Id, running: c?.State.Running, startedAt: c?.State.StartedAt, adj: h?.OomScoreAdj, memory: h?.Memory, swap: h?.MemorySwap, reservation: h?.MemoryReservation };
  };

  it("db-drift reports and never recreates", async () => {
    const standIns = dbStandIns();
    try {
      const s = standIns.start();
      const target = standIns.driftFor(s, await composeSettings(["-f", COMPOSE_FILE], "db-prod"));
      const before = standIns.containersOf(s).map(inspectDb);
      expect(before).toHaveLength(1);
      expect(before[0]?.adj).toBe(0);
      const run = spawnDeploy("production", { HOURGLASS_STANDIN_DB_DRIFT: JSON.stringify(target) });
      const code = await run.exit;
      console.log(run.out());
      expect(code).toBe(0);
      expect(run.out()).toMatch(/!! db-prod settings differ from compose: .*oomScoreAdj/);
      const last = readFileSync(join(dir, "deploys.tsv"), "utf8").trim().split("\n").at(-1) ?? "";
      expect(last).toContain("\tok\t");
      expect(last).toMatch(/db-prod drift: .*oomScoreAdj/);
      expect(standIns.containersOf(s).map(inspectDb)).toEqual(before);
    } finally {
      standIns.teardown();
      await swapApp(app, prev, "  stand-in: ");
      await waitHealthy(app.url, prev, 60_000);
    }
  }, 900_000);

  it("db-drift fails closed on a second container", async () => {
    const standIns = dbStandIns();
    try {
      const s = standIns.start();
      const target = standIns.driftFor(s, await composeSettings(["-f", COMPOSE_FILE], "db-prod"));
      standIns.strayContainer(s);
      const before = standIns.containersOf(s).map(inspectDb);
      expect(before).toHaveLength(2);
      const run = spawnDeploy("production", { HOURGLASS_STANDIN_DB_DRIFT: JSON.stringify(target) });
      await expectOnPrevious(await run.exit, run.out(), "\tdb-drift\t");
      expect(run.out()).toContain("✘ db-drift failed: db-prod has 2 containers");
      expect(run.out()).not.toContain(`swapping ${app.name}`);
      expect(standIns.containersOf(s).map(inspectDb)).toEqual(before);
    } finally {
      standIns.teardown();
    }
  }, 600_000);

  it("a production deploy never runs a mutating docker command on db-prod, and never a compose up without --no-deps", async () => {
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
      expect(lines.filter((l) => /db-prod/.test(l) && /(^|\s)(update|stop|restart|kill|rm|pause|unpause|start|create|down|up|run)(\s|$)/.test(l))).toEqual([]);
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
