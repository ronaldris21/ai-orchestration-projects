import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type BrowserContext, type Locator, type Page, chromium } from "@playwright/test";
import { browserLaunch } from "../lib/browser";
import { PROJECT_ROOT } from "../lib/env";
import type { ClickTarget, Command, Invocation } from "./args";
import { type Output, type StepResult, combine, fail, redactText } from "./output";
import { withSessionLock } from "./session-lock";
import { MISSING_PASSWORD, PERSONAS_DOC, findPassword, parsePersonas, resolvePersona } from "./personas";
import { type Access, customerWorkspace, isMutating, onTarget, portOf, refusal, requestAllowed, sameOrigin, targetAccess } from "./policy";
import { type Blocked, startProxy } from "./proxy";

export const STATE_DIR = join(PROJECT_ROOT, ".ai-setup", "runs", "hg");
export const TIMER_MISSING = "timer bar not on this build";
export const NOT_LOGGED_IN = "not logged in: run `pnpm hg login` first";

type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;
type SavedState = { origin: string; url: string; storage: StorageState };

function statePath(run: string, session: string) {
  return join(STATE_DIR, session === "default" ? `${run}.json` : `${run}.${session}.json`);
}

function loadState(file: string, target: URL): SavedState | null {
  if (!existsSync(file)) return null;
  const saved = JSON.parse(readFileSync(file, "utf8")) as SavedState;
  return saved.origin === target.origin && sameOrigin(saved.url, target) ? saved : null;
}

function saveState(file: string, state: SavedState) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
  chmodSync(file, 0o600);
}

async function headerWorkspace(page: Page): Promise<string | null> {
  const name = page.locator("header [data-testid=workspace-name]").first();
  if ((await name.count()) === 0) return null;
  return (await name.textContent())?.trim() || null;
}

/** Lets a click's server action or client navigation start, then waits for the network to go quiet. */
async function settle(page: Page) {
  await page.waitForTimeout(300);
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
}

async function pageHeading(page: Page): Promise<string | null> {
  const h1 = page.locator("h1").first();
  if ((await h1.count()) === 0) return null;
  return (await h1.textContent())?.trim() || null;
}

const SECRET_FIELD = /pass(word)?|token|secret|api[-_ ]?key|\bkey\b|otp|one-time/i;
const FIELDS = "input, textarea";

/**
 * The one secret detector: password inputs, and fields whose accessible-name sources (aria-labelledby, aria-label,
 * `<label>` by `for` or by wrapping, placeholder, title) or name, id or autocomplete look like a password, token, key
 * or secret. Returns their positions among `input, textarea` (for screenshot masks)
 * and their non-empty values (for text redaction).
 */
async function secretFields(page: Page): Promise<{ indexes: number[]; values: string[] }> {
  return page.evaluate(
    ({ source, selector }) => {
      const pattern = new RegExp(source, "i");
      const indexes: number[] = [];
      const values: string[] = [];
      Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(selector)).forEach((el, i) => {
        const labelledBy = (el.getAttribute("aria-labelledby") ?? "")
          .split(/\s+/)
          .filter(Boolean)
          .map((id) => document.getElementById(id)?.textContent ?? "");
        const labels = el.labels ? Array.from(el.labels).map((l) => l.textContent ?? "") : [];
        const hints = [
          ...labelledBy,
          el.getAttribute("aria-label") ?? "",
          ...labels,
          el.getAttribute("placeholder") ?? "",
          el.getAttribute("title") ?? "",
          el.name,
          el.id,
          el.getAttribute("autocomplete") ?? "",
        ];
        if (!((el instanceof HTMLInputElement && el.type === "password") || hints.some((h) => pattern.test(h)))) return;
        indexes.push(i);
        if (el.value) values.push(el.value);
      });
      return { indexes, values };
    },
    { source: SECRET_FIELD.source, selector: FIELDS },
  );
}

function looksSecret(command: Extract<Command, { name: "fill" }>): boolean {
  return SECRET_FIELD.test("label" in command.field ? command.field.label : command.field.name);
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

function describe(target: ClickTarget) {
  if ("text" in target) return `text "${target.text}"`;
  return "label" in target ? `element labelled "${target.label}"` : `${target.role} named "${target.name}"`;
}

function locate(page: Page, target: ClickTarget): Locator {
  if ("text" in target) return page.getByText(target.text, { exact: true });
  return "label" in target ? page.getByLabel(target.label, { exact: true }) : page.getByRole(target.role, { name: target.name, exact: true });
}

type Secrets = string[];
type DialogRecord = { type: string; message: string; accepted: boolean };
/** Browser dialogs are answered as they open: accepted when the next step is `confirm`, else dismissed. */
type DialogLog = { answer: "accept" | "dismiss"; seen: DialogRecord | null };
type Ctx = { base: URL; access: Access; secrets: Secrets; dialog: DialogLog };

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

async function step(page: Page, command: Command, { base, access, secrets, dialog }: Ctx): Promise<StepResult> {
  if (command.name === "timer" && new URL(page.url()).pathname !== "/tracker") {
    await page.goto(new URL("/tracker", base).href);
    await settle(page);
    const landed = new URL(page.url()).pathname;
    if (landed === "/login") return fail(NOT_LOGGED_IN, "timer", { url: page.url() });
    if (landed !== "/tracker") return fail(`the tracker redirected to ${landed}`, "timer", await where(page));
  }
  if (isMutating(command)) {
    const workspace = await headerWorkspace(page);
    const refused = refusal(command, { access, workspace, pathname: new URL(page.url()).pathname, heading: await pageHeading(page) });
    if (refused) return fail(refused, command.name, { url: page.url(), workspace });
  }
  switch (command.name) {
    case "doctor":
      return fail("doctor does not run in a page", "doctor");
    case "login":
      return login(page, command, base, secrets);
    case "goto":
      await page.goto(new URL(command.path, base).href);
      await settle(page);
      return { ok: true, command: "goto", ...(await where(page)) };
    case "reload":
      await page.reload();
      await settle(page);
      return { ok: true, command: "reload", ...(await where(page)) };
    case "confirm":
    case "dismiss":
      if (dialog.seen === null) return fail("no dialog appeared in the previous step", command.name, await where(page));
      return { ok: true, command: command.name, dialog: dialog.seen, ...(await where(page)) };
    case "click": {
      const what = describe(command.target);
      const target = await single(locate(page, command.target), what);
      if (!target.ok) return fail(target.error, "click", await where(page));
      const href = await target.el.getAttribute("href");
      if (href && !sameOrigin(href, base)) return fail(`refusing to follow a link off the target: ${href}`, "click", await where(page));
      await target.el.click();
      if (href && !href.startsWith("#")) await page.waitForURL(new URL(href, page.url()).href);
      await settle(page);
      return { ok: true, command: "click", clicked: what, ...(await where(page)) };
    }
    case "fill": {
      const what = describe(command.field);
      const target = await single(locate(page, command.field), what);
      if (!target.ok) return fail(target.error, "fill", await where(page));
      if (looksSecret(command)) secrets.push(command.value);
      await target.el.fill(command.value);
      if (command.submit) await target.el.press("Enter");
      await settle(page);
      return { ok: true, command: "fill", filled: what, submitted: command.submit, ...(await where(page)) };
    }
    case "select": {
      const what = describe(command.field);
      const target = await single(locate(page, command.field), what);
      if (!target.ok) return fail(target.error, "select", await where(page));
      const selected = await target.el.selectOption(command.option);
      if (command.submit) {
        const submitted = await target.el.evaluate((el) => {
          const form = (el as HTMLSelectElement).form;
          form?.requestSubmit();
          return form !== null;
        });
        if (!submitted) return fail(`${what} is not in a form, so --submit has nothing to submit`, "select", await where(page));
      }
      await settle(page);
      return { ok: true, command: "select", selected: what, values: selected, submitted: command.submit, ...(await where(page)) };
    }
    case "snapshot": {
      secrets.push(...(await secretFields(page)).values);
      const aria = redactText(await page.ariaSnapshot(), secrets);
      if (command.path === undefined) return { ok: true, command: "snapshot", ...(await where(page)), aria };
      const path = resolve(command.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, aria);
      return { ok: true, command: "snapshot", ...(await where(page)), path, lines: aria.split("\n").length };
    }
    case "screenshot": {
      const path = resolve(command.path);
      mkdirSync(dirname(path), { recursive: true });
      const secret = await secretFields(page);
      secrets.push(...secret.values);
      await page.screenshot({ path, fullPage: true, mask: secret.indexes.map((i) => page.locator(FIELDS).nth(i)) });
      return { ok: true, command: "screenshot", ...(await where(page)), path, masked: secret.indexes.length };
    }
    case "timer":
      return timer(page, command);
  }
}

const PORT_RULE = "use localhost on 3000, 3100 or 3300-3399 (read and write) or 3200 (read only)";

async function doctor(url: URL): Promise<StepResult> {
  const port = portOf(url);
  const access = targetAccess(url);
  let health: Record<string, unknown>;
  let healthy = false;
  if (access === "none") health = { skipped: "target not allowed" };
  else {
    try {
      const res = await fetch(new URL("/api/health", url), { signal: AbortSignal.timeout(5000) });
      const body = (await res.json()) as { status?: string; env?: string; version?: string; db?: string };
      healthy = res.ok;
      health = { httpStatus: res.status, status: body.status, env: body.env, version: body.version, db: body.db };
    } catch (err) {
      health = { error: (err as Error).message };
    }
  }
  const password = findPassword();
  const result = {
    command: "doctor",
    url: url.origin,
    port,
    portAllowed: access !== "none",
    access,
    health,
    personaPassword: { name: "PERSONA_PASSWORD", set: password !== null, source: password?.source ?? null },
  };
  if (access === "none") return { ok: false, error: `port ${port} is not allowed: ${PORT_RULE}`, ...result };
  if (!healthy) return { ok: false, error: "health check failed", ...result };
  return { ok: true, ...result };
}

/** Runs every step in one page with the run's saved session, then saves the session and the last URL. */
export async function run(invocation: Invocation, secrets: Secrets): Promise<Output> {
  const { url, run: runId, session, steps } = invocation;
  if (steps.length === 1 && steps[0].name === "doctor") return doctor(url);
  const access = targetAccess(url);
  if (access === "none") return fail(`port ${portOf(url)} is not allowed: ${PORT_RULE}`, steps[0].name);
  const password = findPassword();
  if (password) secrets.push(password.value);
  return withSessionLock(`${runId}.${session}`, () => drive(invocation, access, secrets));
}

/**
 * Every request the browser makes goes through `startProxy`, which checks each redirect hop and WebSocket. The route
 * and WebSocket handlers below refuse the first hop before it reaches the proxy, and service workers are blocked.
 */
async function confine(context: BrowserContext, target: URL, access: Access, blocked: Blocked[]) {
  await context.route("**/*", (route) => {
    const request = route.request();
    const facts = { url: request.url(), method: request.method() };
    if (requestAllowed(facts, target, access)) return route.continue();
    blocked.push({ ...facts, reason: onTarget(facts.url, target) ? "read-only target" : "off target" });
    return route.abort("blockedbyclient");
  });
  await context.routeWebSocket(/.*/, (ws) => {
    if (access === "write" && onTarget(ws.url(), target)) return ws.connectToServer();
    blocked.push({ url: ws.url(), method: "WEBSOCKET", reason: onTarget(ws.url(), target) ? "read-only target" : "off target" });
    return ws.close();
  });
}

async function drive({ url, run: runId, session, steps }: Invocation, access: Access, secrets: Secrets): Promise<Output> {
  const file = statePath(runId, session);
  const saved = loadState(file, url);
  const { channel, launchOptions } = browserLaunch();
  const blocked: Blocked[] = [];
  const proxy = await startProxy(url, access, (b) => blocked.push(b));
  const browser = await chromium
    .launch({ ...launchOptions, channel, headless: true, proxy: { server: proxy.server, bypass: "<-loopback>" } })
    .catch(async (err: unknown) => {
      await proxy.close();
      throw err;
    });
  try {
    const context = await browser.newContext({ storageState: saved?.storage, viewport: { width: 1440, height: 800 }, serviceWorkers: "block" });
    context.setDefaultTimeout(10_000);
    context.setDefaultNavigationTimeout(20_000);
    await confine(context, url, access, blocked);
    const page = await context.newPage();
    const dialog: DialogLog = { answer: "dismiss", seen: null };
    page.on("dialog", (d) => {
      dialog.seen = { type: d.type(), message: d.message(), accepted: dialog.answer === "accept" };
      void (dialog.answer === "accept" ? d.accept() : d.dismiss());
    });
    await page.goto(saved?.url ?? url.href);
    await settle(page);
    const results: StepResult[] = [];
    try {
      for (const [i, command] of steps.entries()) {
        const answersDialog = command.name === "confirm" || command.name === "dismiss";
        if (!answersDialog) {
          dialog.answer = steps[i + 1]?.name === "confirm" ? "accept" : "dismiss";
          dialog.seen = null;
        }
        blocked.length = 0;
        let result = await step(page, command, { base: url, access, secrets, dialog }).catch((err: Error) => fail(err.message.split("\n")[0], command.name, { url: page.url() }));
        if (!sameOrigin(page.url(), url)) result = fail(`left the target origin (${new URL(page.url()).origin})`, command.name);
        if (!answersDialog && dialog.seen) result = { ...result, dialog: dialog.seen };
        if (blocked.length > 0) result = { ...result, blocked: [...blocked] };
        results.push(result);
        secrets.push(...(await secretFields(page).catch(() => ({ values: [] }))).values);
        if (!result.ok) break;
      }
    } finally {
      const last = sameOrigin(page.url(), url) ? page.url() : url.href;
      saveState(file, { origin: url.origin, url: last, storage: await context.storageState() });
    }
    return combine(results);
  } finally {
    await browser.close();
    await proxy.close();
  }
}
