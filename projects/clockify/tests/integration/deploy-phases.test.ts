// A deploy stopped at any phase must end with the old image serving, the lock free, nothing still running, and a
// non-zero exit. The real deploy steps run against a stand-in production on the testing environment (app-test plus a
// throwaway database on the testing server; fixtures/standin-deploy.ts), never against production.
// Needs Docker and a running app-test; skipped otherwise, or while a real deploy holds the lock.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type ThrowawayDb, createMigratedThrowawayDb } from "../../scripts/lib/db";
import { envUrl } from "../../scripts/lib/deploy/database";
import { APP, runningImage, shaOfImage, smokeTest, waitHealthy } from "../../scripts/lib/deploy/docker";
import { acquireLock } from "../../scripts/lib/lock";
import { HOST } from "../../scripts/lib/proc";

const current = spawnSync("docker", ["inspect", "-f", "{{.Config.Image}}", "clockify-app-test-1"], { encoding: "utf8" }).stdout?.trim() ?? "";
const ready = current.startsWith("hourglass:");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Run = { child: ChildProcess; out: () => string; exit: Promise<number | null> };

describe.skipIf(!ready)("deploy stopped at each phase (stand-in production on the testing environment)", () => {
  const prev = shaOfImage(current);
  let db: ThrowawayDb;
  let dir: string;

  beforeAll(async () => {
    db = await createMigratedThrowawayDb("ci");
    dir = mkdtempSync(join(tmpdir(), "hourglass-phases-"));
  }, 60_000);
  afterAll(async () => {
    await db?.drop();
    rmSync(dir, { recursive: true, force: true });
  });

  async function start(phase: string, seconds: number): Promise<Run | "busy"> {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", join(process.cwd(), "tests/integration/fixtures/standin-deploy.ts"), db.name, join(dir, "backups"), join(dir, "deploys.tsv")],
      { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOURGLASS_DEPLOY_SLOW_PHASE: phase, HOURGLASS_DEPLOY_SLOW_S: String(seconds) } },
    );
    let out = "";
    child.stdout?.on("data", (c: Buffer) => (out += c.toString()));
    child.stderr?.on("data", (c: Buffer) => (out += c.toString()));
    const exit = new Promise<number | null>((r) => child.once("exit", (code, sig) => r(code ?? (sig ? 128 : null))));
    const end = Date.now() + 240_000;
    while (!out.includes(`holding ${phase}`)) {
      if (child.exitCode !== null) {
        if (child.exitCode === 75) return "busy";
        throw new Error(`stand-in deploy ended before reaching ${phase}:\n${out}`);
      }
      if (Date.now() > end) throw new Error(`never reached ${phase}:\n${out}`);
      await sleep(100);
    }
    return { child, out: () => out, exit };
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
  async function expectStopped(run: Run, reason: string) {
    const code = await run.exit;
    console.log(run.out());
    expect(code).not.toBe(0);
    expect(shaOfImage(await runningImage("app-test"))).toBe(prev);
    await waitHealthy(APP["app-test"].url, prev, 30_000);
    await sleep(8000);
    expect(shaOfImage(await runningImage("app-test"))).toBe(prev);
    await waitHealthy(APP["app-test"].url, prev, 5_000);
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
      await expectStopped(run, "interrupted during");
      if (phase === "swap" || phase === "smoke") expect(run.out()).toContain(`swapped app-test back to hourglass:${prev}`);
      else expect(run.out()).not.toContain("swapping app-test");
    }, 300_000);
  }

  it("SIGTERM during migrate: the migration finishes, the swap never starts, the old container keeps serving", async (ctx) => {
    const run = await start("migrate", 6);
    if (run === "busy") return ctx.skip();
    run.child.kill("SIGTERM");
    await sleep(300);
    run.child.kill("SIGTERM"); // a second signal only logs
    await expectStopped(run, "interrupted during prod");
    expect(run.out()).toContain("received again");
    expect(run.out()).toContain("app-test was never swapped");
    expect(run.out()).not.toContain("swapping app-test");
  }, 300_000);

  it("lock lost during migrate: no swap after it", async (ctx) => {
    const run = await start("migrate", 6);
    if (run === "busy") return ctx.skip();
    await killLockConnection(run.child.pid ?? 0);
    await expectStopped(run, "deploy lock lost during prod");
    expect(run.out()).not.toContain("swapping app-test");
  }, 300_000);

  it("lock lost during the swap: swapped back", async (ctx) => {
    const run = await start("swap", 60);
    if (run === "busy") return ctx.skip();
    await killLockConnection(run.child.pid ?? 0);
    await expectStopped(run, "deploy lock lost during prod");
    expect(run.out()).toContain(`swapped app-test back to hourglass:${prev}`);
  }, 300_000);

  async function runToEnd(mode: "testing" | "production", env: Record<string, string>): Promise<{ code: number | null; out: string } | "busy"> {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", join(process.cwd(), "tests/integration/fixtures/standin-deploy.ts"), db.name, join(dir, "backups"), join(dir, "deploys.tsv"), mode],
      { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } },
    );
    let out = "";
    child.stdout?.on("data", (c: Buffer) => (out += c.toString()));
    child.stderr?.on("data", (c: Buffer) => (out += c.toString()));
    const code = await new Promise<number | null>((r) => child.once("exit", (c) => r(c)));
    return code === 75 ? "busy" : { code, out };
  }

  for (const mode of ["testing", "production"] as const) {
    it(`a failed smoke on ${mode} ends on the previous image (${mode === "testing" ? "real testing step" : "stand-in production"})`, async (ctx) => {
      const r = await runToEnd(mode, { HOURGLASS_DEPLOY_BREAK_SMOKE: "1" });
      if (r === "busy") return ctx.skip();
      console.log(r.out);
      expect(r.code).toBe(1);
      expect(r.out).toContain(`${mode === "testing" ? "test" : "prod"} failed`);
      expect(r.out).toContain(`swapped app-test back to hourglass:${prev}`);
      expect(shaOfImage(await runningImage("app-test"))).toBe(prev);
      await waitHealthy(APP["app-test"].url, prev, 30_000);
      const last = readFileSync(join(dir, "deploys.tsv"), "utf8").trim().split("\n").at(-1) ?? "";
      expect(last).toContain("\tfailed\t");
    }, 300_000);
  }

  it("afterwards the old image passes the smoke suite", async () => {
    await smokeTest(APP["app-test"].url, APP["app-test"].env, prev, "  smoke: ");
  }, 120_000);
});
