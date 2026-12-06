import { execFile } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { PASSWORD, signUp } from "./helpers";

const exec = promisify(execFile);
const PROJECT_ROOT = join(import.meta.dirname, "..", "..");
const TIMER_MISSING = "timer bar not on this build";

type HgResult = { code: number; stdout: string; json: Record<string, unknown> & { ok: boolean; error?: string } };

/** Runs `pnpm hg` the way an agent does: a fresh process per command, the session carried in the run's state file. */
function hgRunner(run: string) {
  return async (...args: string[]): Promise<HgResult> => {
    const env = { ...process.env, HG_URL: process.env.E2E_BASE_URL, HG_RUN: run, PERSONA_PASSWORD: PASSWORD };
    const out = await exec(process.execPath, ["--import", "tsx", "scripts/hg.ts", ...args], { cwd: PROJECT_ROOT, env }).then(
      ({ stdout }) => ({ code: 0, stdout }),
      (err: { code: number; stdout: string }) => ({ code: err.code, stdout: err.stdout }),
    );
    expect(out.stdout).not.toContain(PASSWORD);
    expect(out.stdout.trim().split("\n")).toHaveLength(1);
    return { ...out, json: JSON.parse(out.stdout) };
  };
}

function runId(label: string) {
  return `e2e-${label}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

test.describe("desktop: pnpm hg", () => {
  test.setTimeout(120_000);
  const runs: string[] = [];
  test.afterAll(() => {
    for (const run of runs) rmSync(join(PROJECT_ROOT, ".ai-setup", "runs", "hg", `${run}.json`), { force: true });
  });

  test("doctor reports the target, its health and the persona password by name only", async () => {
    const run = runId("doctor");
    runs.push(run);
    const { code, json } = await hgRunner(run)("doctor");
    expect(code).toBe(0);
    expect(json).toMatchObject({
      ok: true,
      command: "doctor",
      url: process.env.E2E_BASE_URL,
      portAllowed: true,
      health: { httpStatus: 200, status: "ok", db: "ok" },
      personaPassword: { name: "PERSONA_PASSWORD", set: true, source: "env" },
    });
    expect(json.port).toBeGreaterThanOrEqual(3300);
    expect(json.port).toBeLessThanOrEqual(3399);
    expect(typeof (json.health as { version: unknown }).version).toBe("string");
  });

  test("login, then snapshot, timer state, a chained edit and a screenshot in a sandbox workspace", async ({ page }, testInfo) => {
    const run = runId("sandbox");
    runs.push(run);
    const hg = hgRunner(run);
    const { email } = await signUp(page, { workspace: "Breaker Sandbox" });

    const login = await hg("login", "--email", email);
    expect(login.code).toBe(0);
    expect(login.json).toMatchObject({ ok: true, command: "login", email, workspace: "Breaker Sandbox", customerWorkspace: false });
    expect(login.json.url).toMatch(/\/tracker$/);

    const snapshot = await hg("snapshot", "--aria");
    expect(snapshot.json).toMatchObject({ ok: true, command: "snapshot", workspace: "Breaker Sandbox" });
    expect(snapshot.json.aria).toContain('link "Settings"');

    const timer = await hg("timer", "state");
    if (timer.json.ok) expect(timer.json).toMatchObject({ command: "timer", running: false });
    else expect(timer.json.error).toBe(TIMER_MISSING);

    const edit = await hg(
      "click", "--role", "link", "--name", "Settings",
      "--then", "click", "--role", "button", "--name", "Edit",
      "--then", "fill", "--label", "Workspace name", "--value", "Breaker Sandbox 2", "--submit",
    );
    expect(edit.code).toBe(0);
    expect(edit.json).toMatchObject({ ok: true, steps: [{ ok: true }, { ok: true }, { ok: true, command: "fill", submitted: true }] });
    await page.goto("/settings");
    await expect(page.getByTestId("settings-workspace-name")).toHaveText("Breaker Sandbox 2");

    const path = testInfo.outputPath("hg-sandbox.png");
    const shot = await hg("screenshot", "--path", path);
    expect(shot.json).toMatchObject({ ok: true, command: "screenshot", path, url: expect.stringMatching(/\/settings$/) });
    expect(existsSync(path)).toBe(true);
  });

  test("refuses mutating commands in a customer workspace and allows read-only ones", async ({ page }) => {
    const run = runId("customer");
    runs.push(run);
    const hg = hgRunner(run);
    const { email } = await signUp(page, { workspace: "Nomad Dev" });

    const login = await hg("login", email);
    expect(login.json).toMatchObject({ ok: true, workspace: "Nomad Dev", customerWorkspace: true });

    const nav = await hg("click", "--role", "link", "--name", "Settings");
    expect(nav.json).toMatchObject({ ok: true, url: expect.stringMatching(/\/settings$/) });

    for (const args of [
      ["click", "--role", "button", "--name", "Edit"],
      ["fill", "--label", "Workspace name", "--value", "Hijacked", "--submit"],
      ["timer", "start", "--description", "should not start"],
      ["timer", "stop"],
    ]) {
      const refused = await hg(...args);
      expect(refused.code, args.join(" ")).toBe(1);
      expect(refused.json, args.join(" ")).toMatchObject({ ok: false, error: "customer workspace", workspace: "Nomad Dev" });
    }

    const snapshot = await hg("snapshot", "--aria");
    expect(snapshot.json).toMatchObject({ ok: true, workspace: "Nomad Dev" });

    await page.goto("/settings");
    await expect(page.getByTestId("settings-workspace-name")).toHaveText("Nomad Dev");
  });
});
