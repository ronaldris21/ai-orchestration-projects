import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type BrowserContext, type Locator, type Page, chromium } from "@playwright/test";
import { browserLaunch } from "../lib/browser";
import { PROJECT_ROOT } from "../lib/env";
import type { Command, Field, Invocation } from "./args";
import { type Output, type StepResult, combine, fail } from "./output";
import { MISSING_PASSWORD, PERSONAS_DOC, findPassword, parsePersonas, resolvePersona } from "./personas";
import { customerWorkspace, isAllowedPort, isMutating, portOf, refusal } from "./policy";

export const STATE_DIR = join(PROJECT_ROOT, ".ai-setup", "runs", "hg");
export const TIMER_MISSING = "timer bar not on this build";
export const NOT_LOGGED_IN = "not logged in: run `pnpm hg login` first";

type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;
type SavedState = { origin: string; url: string; storage: StorageState };

function statePath(run: string) {
  return join(STATE_DIR, `${run}.json`);
}

function loadState(run: string, origin: string): SavedState | null {
  const file = statePath(run);
  if (!existsSync(file)) return null;
  const saved = JSON.parse(readFileSync(file, "utf8")) as SavedState;
  return saved.origin === origin ? saved : null;
}

function saveState(run: string, state: SavedState) {
  mkdirSync(STATE_DIR, { recursive: true });
  const file = statePath(run);
  writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
  chmodSync(file, 0o600);
}

async function headerWorkspace(page: Page): Promise<string | null> {
  const name = page.locator("header [data-testid=workspace-name]").first();
  if ((await name.count()) === 0) return null;
  return (await name.textContent())?.trim() || null;
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
}

async function where(page: Page) {
  const workspace = await headerWorkspace(page);
  return { url: page.url(), workspace, customerWorkspace: workspace !== null && customerWorkspace(workspace) !== null };
}

/** The single visible element a locator names, or why there isn't exactly one. */
async function single(locator: Locator, what: string): Promise<{ ok: true; el: Locator } | { ok: false; error: string }> {
  const visible = locator.filter({ visible: true });
  try {
    await visible.first().waitFor({ state: "visible", timeout: 5000 });
  } catch {
    return { ok: false, error: `no visible ${what}` };
  }
  const n = await visible.count();
  return n === 1 ? { ok: true, el: visible } : { ok: false, error: `${n} visible elements match ${what}` };
}

function describeField(field: Field) {
  return "label" in field ? `field labelled "${field.label}"` : `${field.role} named "${field.name}"`;
}

type Secrets = string[];

async function login(page: Page, command: Extract<Command, { name: "login" }>, base: URL, secrets: Secrets): Promise<StepResult> {
  let email: string;
  if ("email" in command.who) email = command.who.email;
  else {
    const resolved = resolvePersona(parsePersonas(readFileSync(PERSONAS_DOC, "utf8")), command.who.persona);
    if (!resolved.ok) return fail(resolved.error, "login");
    email = resolved.email;
  }
  const password = findPassword();
  if (!password) return fail(MISSING_PASSWORD, "login");
  secrets.push(password.value);

  await page.context().clearCookies();
  await page.goto(new URL("/login", base).href);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password.value);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  const alert = page.locator("form").getByRole("alert");
  const outcome = await Promise.race([
    page.waitForURL((u) => u.pathname !== "/login", { timeout: 15_000 }).then(() => "in" as const, () => "timeout" as const),
    alert.first().waitFor({ timeout: 15_000 }).then(() => "alert" as const, () => "timeout" as const),
  ]);
  if (outcome === "alert") return fail(`login failed: ${(await alert.first().textContent())?.trim()}`, "login", { email });
  if (outcome === "timeout") return fail("login failed: still on /login after 15s", "login", { email });
  await settle(page);
  return { ok: true, command: "login", email, ...(await where(page)) };
}

async function timerState(bar: Locator) {
  const running = await bar.getByRole("button", { name: "Stop", exact: true }).isVisible();
  const description = await bar.getByRole("textbox", { name: "Description" }).inputValue().catch(() => "");
  const elapsed = (await bar.getByTestId("timer-elapsed").textContent().catch(() => null))?.trim() ?? null;
  return { running, description, elapsed };
}

async function timer(page: Page, command: Extract<Command, { name: "timer" }>): Promise<StepResult> {
  const bar = page.getByRole("region", { name: "Timer", exact: true });
  await bar.waitFor({ timeout: 3000 }).catch(() => {});
  if ((await bar.count()) === 0) return fail(TIMER_MISSING, "timer", await where(page));
  const before = await timerState(bar);
  if (command.action === "start") {
    if (before.running) return fail("timer already running", "timer", { ...before, ...(await where(page)) });
    if (command.description !== undefined) await bar.getByRole("textbox", { name: "Description" }).fill(command.description);
    await bar.getByRole("button", { name: "Start", exact: true }).click();
    await bar.getByRole("button", { name: "Stop", exact: true }).waitFor();
  } else if (command.action === "stop") {
    if (!before.running) return fail("no timer running", "timer", { ...before, ...(await where(page)) });
    await bar.getByRole("button", { name: "Stop", exact: true }).click();
    await bar.getByRole("button", { name: "Start", exact: true }).waitFor();
  }
  await settle(page);
  return { ok: true, command: "timer", action: command.action, ...(await timerState(bar)), ...(await where(page)) };
}

async function step(page: Page, command: Command, base: URL, secrets: Secrets): Promise<StepResult> {
  if (command.name === "timer" && new URL(page.url()).pathname !== "/tracker") {
    await page.goto(new URL("/tracker", base).href);
    await settle(page);
    if (new URL(page.url()).pathname === "/login") return fail(NOT_LOGGED_IN, "timer", { url: page.url() });
  }
  if (isMutating(command)) {
    const workspace = await headerWorkspace(page);
    const refused = refusal(command, { workspace, pathname: new URL(page.url()).pathname });
    if (refused) return fail(refused, command.name, { url: page.url(), workspace });
  }
  switch (command.name) {
    case "doctor":
      return fail("doctor does not run in a page", "doctor");
    case "login":
      return login(page, command, base, secrets);
    case "click": {
      const what = `${command.role} named "${command.text}"`;
      const target = await single(page.getByRole(command.role, { name: command.text, exact: true }), what);
      if (!target.ok) return fail(target.error, "click", await where(page));
      const href = await target.el.getAttribute("href");
      await target.el.click();
      if (href && !href.startsWith("#")) await page.waitForURL(new URL(href, page.url()).href);
      await settle(page);
      return { ok: true, command: "click", clicked: what, ...(await where(page)) };
    }
    case "fill": {
      const what = describeField(command.field);
      const locator = "label" in command.field ? page.getByLabel(command.field.label, { exact: true }) : page.getByRole(command.field.role, { name: command.field.name, exact: true });
      const target = await single(locator, what);
      if (!target.ok) return fail(target.error, "fill", await where(page));
      await target.el.fill(command.value);
      if (command.submit) {
        await target.el.press("Enter");
        await settle(page);
      }
      return { ok: true, command: "fill", filled: what, submitted: command.submit, ...(await where(page)) };
    }
    case "snapshot": {
      const aria = await page.ariaSnapshot();
      if (command.path === undefined) return { ok: true, command: "snapshot", ...(await where(page)), aria };
      const path = resolve(command.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, aria);
      return { ok: true, command: "snapshot", ...(await where(page)), path, lines: aria.split("\n").length };
    }
    case "screenshot": {
      const path = resolve(command.path);
      mkdirSync(dirname(path), { recursive: true });
      await page.screenshot({ path, fullPage: true });
      return { ok: true, command: "screenshot", ...(await where(page)), path };
    }
    case "timer":
      return timer(page, command);
  }
}

async function doctor(url: URL): Promise<StepResult> {
  const port = portOf(url);
  const portAllowed = isAllowedPort(port);
  let health: Record<string, unknown>;
  let healthy = false;
  try {
    const res = await fetch(new URL("/api/health", url), { signal: AbortSignal.timeout(5000) });
    const body = (await res.json()) as { status?: string; env?: string; version?: string; db?: string };
    healthy = res.ok;
    health = { httpStatus: res.status, status: body.status, env: body.env, version: body.version, db: body.db };
  } catch (err) {
    health = { error: (err as Error).message };
  }
  const password = findPassword();
  const result = {
    command: "doctor",
    url: url.origin,
    port,
    portAllowed,
    health,
    personaPassword: { name: "PERSONA_PASSWORD", set: password !== null, source: password?.source ?? null },
  };
  if (!portAllowed) return { ok: false, error: `port ${port} is not allowed: use 3100, 3200 or 3300-3399`, ...result };
  if (!healthy) return { ok: false, error: "health check failed", ...result };
  return { ok: true, ...result };
}

/** Runs every step in one page with the run's saved session, then saves the session and the last URL. */
export async function run(invocation: Invocation, secrets: Secrets): Promise<Output> {
  const { url, run: runId, steps } = invocation;
  if (steps.length === 1 && steps[0].name === "doctor") return doctor(url);
  const port = portOf(url);
  if (!isAllowedPort(port)) return fail(`port ${port} is not allowed: use 3100, 3200 or 3300-3399`, steps[0].name);

  const saved = loadState(runId, url.origin);
  const { channel, launchOptions } = browserLaunch();
  const browser = await chromium.launch({ ...launchOptions, channel, headless: true });
  try {
    const context = await browser.newContext({ storageState: saved?.storage, viewport: { width: 1440, height: 800 } });
    context.setDefaultTimeout(10_000);
    context.setDefaultNavigationTimeout(20_000);
    const page = await context.newPage();
    await page.goto(saved?.url ?? url.href);
    await settle(page);
    const results: StepResult[] = [];
    try {
      for (const command of steps) {
        const result = await step(page, command, url, secrets).catch((err: Error) => fail(err.message.split("\n")[0], command.name, { url: page.url() }));
        results.push(result);
        if (!result.ok) break;
      }
    } finally {
      saveState(runId, { origin: url.origin, url: page.url(), storage: await context.storageState() });
    }
    return combine(results);
  } finally {
    await browser.close();
  }
}
