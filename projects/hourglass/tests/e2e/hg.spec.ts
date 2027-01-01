import { execFile } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { CI_E2E_SERVER } from "../../scripts/lib/e2e-server";
import { startStandalone } from "../../scripts/lib/server";
import { addPerson, PASSWORD, signInNewPerson } from "./helpers";

const exec = promisify(execFile);
const PROJECT_ROOT = join(import.meta.dirname, "..", "..");

type HgResult = { code: number; stdout: string; json: Record<string, unknown> & { ok: boolean; error?: string } };

/** Runs `pnpm hg` the way an agent does: a fresh process per command, the session carried in the run's state file. */
function hgRunner(run: string, session = "default", url = process.env.E2E_BASE_URL) {
  return async (...args: string[]): Promise<HgResult> => {
    const env = { ...process.env, HG_URL: url, HG_RUN: run, HG_SESSION: session, PERSONA_PASSWORD: PASSWORD };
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
  test.use(SIGNED_OUT); // each test logs in its own person, in the browser or through hg
  test.setTimeout(120_000);
  const runs: string[] = [];
  test.afterAll(() => {
    for (const run of runs) for (const file of [`${run}.json`, `${run}.b.json`]) rmSync(join(PROJECT_ROOT, ".ai-setup", "runs", "hg", file), { force: true });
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
    expect(json.access).toBe("write");
  });

  test("T6: reaches a server configured under a *.localhost name: doctor, a page through the proxy, and a login", async ({ db }) => {
    const server = await startStandalone({ databaseUrl: process.env.E2E_APP_DATABASE_URL ?? "", ...CI_E2E_SERVER, sharedDatabase: true, host: "hourglass.localhost", quiet: true });
    try {
      const run = runId("named");
      runs.push(run);
      const hg = hgRunner(run, "default", server.url);
      const doctor = await hg("doctor");
      expect(doctor.json).toMatchObject({ ok: true, url: server.url, portAllowed: true, health: { httpStatus: 200, status: "ok" } });
      const shown = await hg("goto", "/login", "--then", "snapshot", "--aria");
      expect(shown.json.ok).toBe(true);
      expect((shown.json.steps as { aria?: string }[])[1].aria).toContain('heading "Log in"');
      const { email } = await addPerson(db, { workspace: "Named Sandbox" });
      const login = await hg("login", "--email", email);
      expect(login.json).toMatchObject({ ok: true, command: "login", email, workspace: "Named Sandbox" });
      expect(login.json.url).toBe(`${server.url}/tracker`);
    } finally {
      await server.stop();
    }
  });

  test("refuses off-machine targets and paths that escape the target", async () => {
    const hg = hgRunner(runId("escape"));
    for (const args of [
      ["login", "breaker", "--url", "https://attacker.test:3200"],
      ["doctor", "--url", "http://192.168.1.10:3100"],
      ["goto", "/\\127.0.0.1:3999/"],
      ["goto", "//127.0.0.1:3999/"],
      ["goto", "/%5C%5C127.0.0.1:3999/"],
      ["goto", "/.//127.0.0.1:3999/"],
    ]) {
      const refused = await hg(...args);
      expect(refused.code, args.join(" ")).toBe(2);
      expect(refused.json.ok).toBe(false);
    }
  });

  test("masks password and secret field values in snapshots, on stdout and in --path files", async ({}, testInfo) => {
    const run = runId("mask");
    runs.push(run);
    const hg = hgRunner(run);
    const fieldSecret = `Field-Secret-${Date.now()}`;
    const path = testInfo.outputPath("signup.yml");
    const out = await hg("goto", "/signup", "--then", "fill", "--label", "Password", "--value", fieldSecret, "--then", "snapshot", "--aria", "--then", "snapshot", "--aria", "--path", path);
    expect(out.json.ok).toBe(true);
    expect(out.stdout).not.toContain(fieldSecret);
    expect((out.json.steps as { aria?: string }[])[2].aria).toMatch(/textbox "Password": \*\*\*/);
    expect(readFileSync(path, "utf8")).not.toContain(fieldSecret);
  });

  test("concurrent calls on one session wait for each other and both finish", async ({ db }) => {
    const run = runId("parallel");
    runs.push(run);
    const hg = hgRunner(run);
    const { email } = await addPerson(db, { workspace: "Breaker Sandbox" });
    expect((await hg("login", "--email", email)).json.ok).toBe(true);
    const [a, b] = await Promise.all([hg("goto", "/clients"), hg("goto", "/projects")]);
    expect(a.json).toMatchObject({ ok: true, workspace: "Breaker Sandbox" });
    expect(b.json).toMatchObject({ ok: true, workspace: "Breaker Sandbox" });
    const after = await hg("reload");
    expect(after.json).toMatchObject({ ok: true, workspace: "Breaker Sandbox" });
    expect([a.json.url, b.json.url]).toContain(after.json.url);
  });

  test("login, then snapshot, timer state, a chained edit and a screenshot in a sandbox workspace", async ({ page, db }, testInfo) => {
    const run = runId("sandbox");
    runs.push(run);
    const hg = hgRunner(run);
    const { email } = await signInNewPerson(page, db, { workspace: "Breaker Sandbox" });

    const login = await hg("login", "--email", email);
    expect(login.code).toBe(0);
    expect(login.json).toMatchObject({ ok: true, command: "login", email, workspace: "Breaker Sandbox", customerWorkspace: false });
    expect(login.json.url).toMatch(/\/tracker$/);

    const snapshot = await hg("snapshot", "--aria");
    expect(snapshot.json).toMatchObject({ ok: true, command: "snapshot", workspace: "Breaker Sandbox" });
    expect(snapshot.json.aria).toContain('link "Settings"');

    const timer = await hg("timer", "state");
    expect(timer.json).toMatchObject({ ok: true, command: "timer", running: false });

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

  test("refuses mutating commands in a customer workspace and allows read-only ones", async ({ page, db }) => {
    const run = runId("customer");
    runs.push(run);
    const hg = hgRunner(run);
    const { email } = await signInNewPerson(page, db, { workspace: "Nomad Dev" });

    const login = await hg("login", email);
    expect(login.json).toMatchObject({ ok: true, workspace: "Nomad Dev", customerWorkspace: true });

    for (const args of [["goto", "/clients"], ["reload"], ["click", "--label", "Account menu"], ["click", "--role", "link", "--name", "Team"]]) {
      const allowed = await hg(...args);
      expect(allowed.json, args.join(" ")).toMatchObject({ ok: true, workspace: "Nomad Dev" });
    }
    const team = await hg("select", "--label", "Role", "--option", "admin", "--submit");
    expect(team.json).toMatchObject({ ok: false, error: "customer workspace" });

    const chain = await hg("click", "--role", "link", "--name", "Settings", "--then", "click", "--role", "button", "--name", "Edit");
    expect(chain.code).toBe(1);
    expect(chain.json).toMatchObject({ ok: false, steps: [{ ok: true, url: expect.stringMatching(/\/settings$/) }, { ok: false, error: "customer workspace" }] });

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

  test("refuses fill on the timer bar's autosaving Description in a customer workspace, and nothing is written", async ({ page, db }) => {
    const run = runId("customer-timer");
    runs.push(run);
    const hg = hgRunner(run);
    const { email } = await signInNewPerson(page, db, { workspace: "Nomad Dev" });

    await page.goto("/tracker");
    const bar = page.getByTestId("timer-bar");
    await bar.getByPlaceholder("What are you working on?").fill("customer original");
    await bar.getByRole("button", { name: "Start" }).click();
    await expect(bar.getByRole("button", { name: "Stop" })).toBeVisible();
    await expect(bar).toHaveAttribute("aria-busy", "false");

    expect((await hg("login", email)).json).toMatchObject({ ok: true, workspace: "Nomad Dev", customerWorkspace: true });
    const refused = await hg("goto", "/tracker", "--then", "fill", "--label", "Description", "--value", "overwritten by hg", "--then", "click", "--role", "link", "--name", "Clients");
    expect(refused.code).toBe(1);
    expect(refused.json).toMatchObject({ ok: false, steps: [{ ok: true }, { ok: false, error: "customer workspace", workspace: "Nomad Dev" }] });
    expect(refused.json.steps).toHaveLength(2);

    // eslint-disable-next-line no-restricted-properties -- proves nothing was autosaved: an absent write has no state to wait for
    await page.waitForTimeout(1500);
    await page.reload();
    await expect(bar.getByPlaceholder("What are you working on?")).toHaveValue("customer original");
    await expect(bar.getByRole("button", { name: "Stop" })).toBeVisible();
  });

  test("invite a member with select, accept it in a second session, then cancel and confirm the remove dialog", async ({ db }) => {
    const run = runId("dialog");
    runs.push(run);
    const owner = hgRunner(run);
    const member = hgRunner(run, "b");
    const { email } = await addPerson(db, { workspace: "Breaker Sandbox" });
    expect((await owner("login", "--email", email)).json.ok).toBe(true);

    const memberEmail = `member-${Date.now()}@sandbox.hourglass.test`;
    const invite = await owner(
      "goto", "/team",
      "--then", "click", "--role", "button", "--name", "Invite",
      "--then", "fill", "--label", "Add new member", "--value", memberEmail,
      "--then", "select", "--label", "Role", "--option", "admin",
      "--then", "click", "--role", "button", "--name", "Create invite",
      "--then", "snapshot", "--aria",
    );
    expect(invite.json).toMatchObject({ ok: true, steps: [{}, {}, {}, { command: "select", values: ["admin"] }, {}, {}] });
    const invitePath = /\/invite\/[\w-]+/.exec(String((invite.json.steps as { aria?: string }[])[5].aria))?.[0];
    expect(invitePath).toBeTruthy();

    await addPerson(db, { name: "Mem", email: memberEmail, workspace: null });
    expect((await member("login", "--email", memberEmail)).json.ok).toBe(true);
    const join = await member("goto", invitePath!, "--then", "click", "--role", "button", "--name", "Accept invite");
    expect(join.json).toMatchObject({ ok: true });
    expect((join.json.steps as { workspace: string }[]).at(-1)).toMatchObject({ workspace: "Breaker Sandbox", url: expect.stringMatching(/\/tracker$/) });

    const kept = await owner(
      "goto", "/team",
      "--then", "click", "--label", "Remove Mem",
      "--then", "snapshot", "--aria",
      "--then", "click", "--role", "button", "--name", "Cancel",
      "--then", "snapshot", "--aria",
    );
    const keptSteps = kept.json.steps as { aria?: string }[];
    expect(kept.json).toMatchObject({ ok: true });
    expect(keptSteps[2].aria).toContain("Remove Mem?");
    expect(keptSteps[2].aria).toContain("They will lose access to Breaker Sandbox.");
    expect(keptSteps[4].aria).toContain("Remove Mem");
    expect(keptSteps[4].aria).not.toContain("Remove Mem?");

    const removed = await owner(
      "goto", "/team",
      "--then", "click", "--label", "Remove Mem",
      "--then", "click", "--role", "button", "--name", "Remove member",
      "--then", "snapshot", "--aria",
    );
    expect(removed.json).toMatchObject({ ok: true });
    expect((removed.json.steps as { aria?: string }[])[3].aria).not.toContain("Remove Mem");

    const cutOff = await member("reload");
    expect(cutOff.json).toMatchObject({ ok: true, workspace: null });
  });
});
