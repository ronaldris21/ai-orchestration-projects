// A deploy stopped mid-swap (signal or lost lock) must leave the app on the image it ran before, healthy and passing
// the smoke suite. Uses app-test as the stand-in for app-prod: production itself only changes through a deploy of main.
// Needs Docker, a running app-test and a second hourglass image; skipped otherwise, or while a deploy holds the lock.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { envUrl } from "../../scripts/lib/deploy/database";
import { APP, IMAGE, runningImage, shaOfImage, smokeTest, waitHealthy } from "../../scripts/lib/deploy/docker";
import { HOST } from "../../scripts/lib/proc";

const docker = (...args: string[]) => spawnSync("docker", args, { encoding: "utf8" });
const current = docker("inspect", "-f", "{{.Config.Image}}", "clockify-app-test-1").stdout?.trim() ?? "";
const other = (docker("images", IMAGE, "--format", "{{.Tag}}").stdout ?? "")
  .split("\n")
  .find((t) => /^[0-9a-f]{12}$/.test(t) && `${IMAGE}:${t}` !== current);
const ready = current.startsWith(`${IMAGE}:`) && !!other;

type Run = { child: ChildProcess; out: () => string; exit: Promise<number | null>; pid: number };

async function startSwap(args: string[], env: Record<string, string> = {}): Promise<Run | "busy"> {
  const child = spawn(process.execPath, ["--import", "tsx", join(process.cwd(), "tests/integration/fixtures/guarded-swap.ts"), ...args], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...env },
  });
  let out = "";
  child.stdout?.on("data", (c: Buffer) => (out += c.toString()));
  child.stderr?.on("data", (c: Buffer) => (out += c.toString()));
  const exit = new Promise<number | null>((r) => child.once("exit", (code, sig) => r(code ?? (sig ? 128 : null))));
  while (!out.includes("READY")) {
    if (child.exitCode !== null) {
      if (out.includes("LockBusyError") || out.includes("is held by")) return "busy";
      throw new Error(`fixture exited early:\n${out}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { child, out: () => out, exit, pid: child.pid ?? 0 };
}

async function until(what: string, cond: () => Promise<boolean>, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function killLockConnection(pid: number) {
  const sql = postgres(envUrl("testing"), { max: 1, onnotice: () => {} });
  try {
    const rows = await sql`select pg_terminate_backend(pid) from pg_stat_activity where application_name = ${`hglock deploy pid=${pid}@${HOST}`.slice(0, 63)}`;
    expect(rows.length).toBe(1);
  } finally {
    await sql.end();
  }
}

async function expectBackOn(prev: string) {
  expect(shaOfImage(await runningImage("app-test"))).toBe(prev);
  await waitHealthy(APP["app-test"].url, prev, 30_000);
  await smokeTest(APP["app-test"].url, APP["app-test"].env, prev, "  smoke: ");
}

describe.skipIf(!ready)("deploy stopped mid-swap (app-test stands in for app-prod)", () => {
  const prev = shaOfImage(current);
  const target = other ?? "";

  it("SIGTERM (twice) while the swap is in flight: children killed and awaited, swapped back, smoke passes", async (ctx) => {
    const run = await startSwap([target], { HOURGLASS_DEPLOY_SLOW_SWAP_S: "30" });
    if (run === "busy") return ctx.skip();
    // The container already runs the new image while the swap command is still in flight.
    await until("app-test on the new image", async () => shaOfImage(await runningImage("app-test")) === target);
    run.child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 300));
    run.child.kill("SIGTERM");
    const code = await run.exit;
    console.log(run.out());
    expect(code).not.toBe(0); // 143 from the signal handler, or 1 if the failure path exits first
    expect(run.out()).toContain("received again");
    expect(run.out()).toContain(`swapped app-test back to hourglass:${prev}`);
    expect(run.out()).toContain("RECORDED interrupted");
    await expectBackOn(prev);
  }, 240_000);

  it("lock lost while the swap is in flight: aborts, swaps back, smoke passes", async (ctx) => {
    const run = await startSwap([target], { HOURGLASS_DEPLOY_SLOW_SWAP_S: "30" });
    if (run === "busy") return ctx.skip();
    await until("app-test on the new image", async () => shaOfImage(await runningImage("app-test")) === target);
    await killLockConnection(run.pid);
    const code = await run.exit;
    console.log(run.out());
    expect(code).toBe(1);
    expect(run.out()).toContain("STOPPED (deploy lock lost)");
    expect(run.out()).toContain(`swapped app-test back to hourglass:${prev}`);
    await expectBackOn(prev);
  }, 240_000);

  it("lock lost before the swap: aborts without touching the app", async (ctx) => {
    const run = await startSwap([target, "pause"]);
    if (run === "busy") return ctx.skip();
    await killLockConnection(run.pid);
    const code = await run.exit;
    console.log(run.out());
    expect(code).toBe(1);
    expect(run.out()).toContain("STOPPED (deploy lock lost)");
    expect(run.out()).not.toContain("SWAPPING");
    expect(shaOfImage(await runningImage("app-test"))).toBe(prev);
  }, 120_000);
});
