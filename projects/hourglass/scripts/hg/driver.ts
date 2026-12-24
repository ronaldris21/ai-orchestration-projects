import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type APIResponse, type BrowserContext, type Locator, type Page, chromium, request } from "@playwright/test";
import { browserLaunch } from "../lib/browser";
import { loopbackProbe, NAMED_APP_HOSTNAMES } from "../lib/app-urls";
import { PROJECT_ROOT } from "../lib/env";
import type { ClickTarget, Command, Invocation } from "./args";
import { isReadable, maskFieldValues, scanFields, screenshotMasks } from "./fields";
import { type Output, type StepResult, combine, fail, redactText, secretForms } from "./output";
import { withSessionLock } from "./session-lock";
import { MISSING_PASSWORD, PERSONAS_DOC, findPassword, parsePersonas, resolvePersona } from "./personas";
import { type Access, customerWorkspace, isMutating, onTarget, portOf, refusal, requestAllowed, sameOrigin, targetAccess } from "./policy";
import { type Blocked, startProxy } from "./proxy";
import { type Mark, type RequestTracker, type SettleResult, attachTracker, DEADLINE_MS, drain, expectFor, pendingRedirect, settle } from "./settle";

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

/** Secrets are scrubbed before the state is written (the URL can carry a submitted value). The file is never printed. */
function saveState(file: string, state: SavedState, secrets: readonly string[]) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(file, redactText(JSON.stringify(state), secrets), { mode: 0o600 });
  chmodSync(file, 0o600);
}

async function headerWorkspace(page: Page): Promise<string | null> {
  const name = page.locator("header [data-testid=workspace-name]").first();
  if ((await name.count()) === 0) return null;
  return (await name.textContent())?.trim() || null;
}

async function pageHeading(page: Page): Promise<string | null> {
  const h1 = page.locator("h1").first();
  if ((await h1.count()) === 0) return null;
  return (await h1.textContent())?.trim() || null;
}

/** Elements whose visible text holds a secret (a known env secret, a password, a field value): screenshot masks. */
async function secretText(page: Page, secrets: Secrets): Promise<Locator[]> {
  const found: Locator[] = [];
  for (const s of new Set(secrets)) {
    if (s.length < 4) continue;
    for (const form of secretForms(s)) {
      const matches = page.getByText(form).filter({ visible: true });
      const n = await matches.count();
      for (let i = 0; i < n; i++) found.push(matches.nth(i));
    }
  }
  return found;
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
type Ctx = { base: URL; access: Access; secrets: Secrets; dialog: DialogLog; tracker: RequestTracker };

/** The failure a step reports when its write did not land. */
async function unsettled(page: Page, command: string, s: Extract<SettleResult, { ok: false }>): Promise<StepResult> {
  return fail(s.error, command, { writes: s.writes, ...(await where(page)) });
}

/** Successful results list the writes the step caused, and only when there were some. */
/**
 * A server action that redirects answers first and the page navigates after rendering the target, which on a loaded
 * browser is silent on the network for longer than QUIET_MS. The step is ok only once the page is at the redirect.
 */
async function arrivedAtRedirect(page: Page, s: Extract<SettleResult, { ok: true }>, base: URL): Promise<SettleResult> {
  const redirect = pendingRedirect(s.writes);
  if (redirect === undefined) return s;
  const target = new URL(redirect, base);
  const here = () => new URL(page.url());
  try {
    await page.waitForURL((url) => url.pathname === target.pathname && url.search === target.search, { timeout: DEADLINE_MS });
  } catch {
    return { ok: false, error: `the write redirected to ${redirect} but the page is still at ${here().pathname} after ${DEADLINE_MS / 1000} s`, writes: s.writes };
  }
  return s;
}

const landed = (s: SettleResult) => (s.writes.length > 0 ? { writes: s.writes } : {});

async function login(page: Page, command: Extract<Command, { name: "login" }>, base: URL, secrets: Secrets, tracker: RequestTracker): Promise<StepResult> {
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

  // No page sees the password: the login form's server action is posted over HTTP, the way a browser without
  // JavaScript submits it, and the session cookie is copied into the browser context (and so the saved storage
  // state). Both requests are GET and POST /login on the target and nothing else (no redirects followed), which the
  // read-only rule allows on :3200. They go direct: the browser's proxy would only see an opaque CONNECT.
  const context = page.context();
  await context.clearCookies();
  // Node can't resolve a `*.localhost` name: dial 127.0.0.1, send the name as Host, and file the cookie under the name.
  const named = NAMED_APP_HOSTNAMES.has(base.hostname);
  const loginUrl = new URL("/login", named ? loopbackProbe(base) : base).href;
  const asName: Record<string, string> = named ? { host: base.host } : {};
  const api = await request.newContext({ maxRedirects: 0, extraHTTPHeaders: asName });
  let res: APIResponse;
  try {
    const form = loginForm(await (await api.get(loginUrl)).text());
    if (!form) return fail("login failed: no login form at /login", "login", { email });
    res = await api.post(loginUrl, { multipart: { ...form, email, password: password.value }, headers: { origin: base.origin } });
    if (res.status() !== 303) {
      const error = /data-testid="form-error"[^>]*>([^<]*)</.exec(await res.text())?.[1];
      return fail(`login failed: ${error ? decodeEntities(error).trim() : `HTTP ${res.status()}`}`, "login", { email });
    }
    await context.addCookies((await api.storageState()).cookies.map((c) => (named ? { ...c, domain: base.hostname } : c)));
  } finally {
    await api.dispose();
  }
  const m = tracker.mark();
  await page.goto(new URL(res.headers().location ?? "/", base).href);
  const s = await settle(tracker, m, "none");
  if (!s.ok) return unsettled(page, "login", s);
  if (new URL(page.url()).pathname === "/login") return fail("login failed: the session was not accepted", "login", { email });
  return { ok: true, command: "login", email, ...(await where(page)) };
}

function decodeEntities(s: string): string {
  return s.replace(/&(quot|amp|lt|gt|#39|#x27);/g, (_, e: string) => ({ quot: '"', amp: "&", lt: "<", gt: ">", "#39": "'", "#x27": "'" })[e] ?? "");
}

/** The hidden fields of the login form (Next's server-action reference, `next`), or null when the page has none. */
export function loginForm(html: string): Record<string, string> | null {
  const form = [...html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]).find((f) => /name="password"/.test(f));
  if (!form) return null;
  const fields: Record<string, string> = {};
  for (const [input] of form.matchAll(/<input\b[^>]*>/g)) {
    if (!/type="hidden"/.test(input)) continue;
    const name = /name="([^"]*)"/.exec(input)?.[1];
    if (name) fields[decodeEntities(name)] = decodeEntities(/value="([^"]*)"/.exec(input)?.[1] ?? "");
  }
  return fields;
}

/** The bar's state. The description prints only while the field passes the allowlist (fields.ts), like any other value. */
async function timerState(page: Page, bar: Locator) {
  const running = await bar.getByRole("button", { name: "Stop", exact: true }).isVisible();
  const field = bar.getByRole("textbox", { name: "Description", exact: true });
  const readable = await isReadable(field, await scanFields(page)).catch(() => false);
  const description = readable ? await field.inputValue().catch(() => "") : "***";
  const elapsed = (await bar.getByTestId("timer-elapsed").textContent().catch(() => null))?.trim() ?? null;
  return { running, description, elapsed };
}

async function timer(page: Page, command: Extract<Command, { name: "timer" }>, tracker: RequestTracker, m: Mark): Promise<StepResult> {
  const bar = page.getByRole("region", { name: "Timer", exact: true });
  await bar.waitFor({ timeout: 3000 }).catch(() => {});
  if ((await bar.count()) === 0) return fail(TIMER_MISSING, "timer", await where(page));
  const before = await timerState(page, bar);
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
  const s = await settle(tracker, m, expectFor(command, false));
  if (!s.ok) return unsettled(page, "timer", s);
  return { ok: true, command: "timer", action: command.action, ...(await timerState(page, bar)), ...(await where(page)), ...landed(s) };
}

async function step(page: Page, command: Command, { base, access, secrets, dialog, tracker }: Ctx): Promise<StepResult> {
  if (command.name === "timer" && new URL(page.url()).pathname !== "/tracker") {
    const entered = tracker.mark();
    await page.goto(new URL("/tracker", base).href);
    const s = await settle(tracker, entered, "none");
    if (!s.ok) return unsettled(page, "timer", s);
    const arrived = new URL(page.url()).pathname;
    if (arrived === "/login") return fail(NOT_LOGGED_IN, "timer", { url: page.url() });
    if (arrived !== "/tracker") return fail(`the tracker redirected to ${arrived}`, "timer", await where(page));
  }
  if (isMutating(command)) {
    const workspace = await headerWorkspace(page);
    const refused = refusal(command, { access, workspace, pathname: new URL(page.url()).pathname, heading: await pageHeading(page) });
    if (refused) return fail(refused, command.name, { url: page.url(), workspace });
  }
  const m = tracker.mark();
  const settleStep = async (submitsForm = false): Promise<SettleResult> => {
    const s = await settle(tracker, m, expectFor(command, dialog.seen?.accepted === true, submitsForm && dialog.seen === null));
    return s.ok ? arrivedAtRedirect(page, s, base) : s;
  };
  switch (command.name) {
    case "doctor":
      return fail("doctor does not run in a page", "doctor");
    case "login":
      return login(page, command, base, secrets, tracker);
    case "goto":
    case "reload": {
      if (command.name === "goto") await page.goto(new URL(command.path, base).href);
      else await page.reload();
      const s = await settleStep();
      if (!s.ok) return unsettled(page, command.name, s);
      return { ok: true, command: command.name, ...(await where(page)), ...landed(s) };
    }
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
      const submitsForm = await target.el.evaluate((el) => (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.type === "submit" && el.form !== null);
      await target.el.click();
      if (href && !href.startsWith("#")) await page.waitForURL(new URL(href, page.url()).href);
      const s = await settleStep(submitsForm);
      if (!s.ok) return unsettled(page, "click", s);
      return { ok: true, command: "click", clicked: what, ...(await where(page)), ...landed(s) };
    }
    case "fill": {
      const what = describe(command.field);
      const target = await single(locate(page, command.field), what);
      if (!target.ok) return fail(target.error, "fill", await where(page));
      if (!(await isReadable(target.el, await scanFields(page)))) secrets.push(command.value);
      await target.el.fill(command.value);
      if (command.submit) await target.el.press("Enter");
      const s = await settleStep();
      if (!s.ok) return unsettled(page, "fill", s);
      return { ok: true, command: "fill", filled: what, submitted: command.submit, ...(await where(page)), ...landed(s) };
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
      const s = await settleStep();
      if (!s.ok) return unsettled(page, "select", s);
      return { ok: true, command: "select", selected: what, values: selected, submitted: command.submit, ...(await where(page)), ...landed(s) };
    }
    case "snapshot": {
      const scan = await scanFields(page);
      secrets.push(...scan.scrub);
      const aria = redactText(maskFieldValues(await page.ariaSnapshot(), scan.readable), secrets);
      if (command.path === undefined) return { ok: true, command: "snapshot", ...(await where(page)), aria };
      const path = resolve(command.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, aria);
      return { ok: true, command: "snapshot", ...(await where(page)), path, lines: aria.split("\n").length };
    }
    case "screenshot": {
      const path = resolve(command.path);
      mkdirSync(dirname(path), { recursive: true });
      const scan = await scanFields(page);
      secrets.push(...scan.scrub);
      const fields = await screenshotMasks(page);
      const text = await secretText(page, secrets);
      await page.screenshot({ path, fullPage: true, mask: [...fields.masks, ...text] });
      return { ok: true, command: "screenshot", ...(await where(page)), path, masked: fields.count, maskedText: text.length };
    }
    case "timer":
      return timer(page, command, tracker, m);
  }
}

const PORT_RULE = "use localhost on 3000, 3100 or 3300-3399 (read and write) or hourglass.localhost:3200 (production, read only)";

async function doctor(url: URL): Promise<StepResult> {
  const port = portOf(url);
  const access = targetAccess(url);
  let health: Record<string, unknown>;
  let healthy = false;
  if (access === "none") health = { skipped: "target not allowed" };
  else {
    try {
      const res = await fetch(new URL("/api/health", loopbackProbe(url)), { signal: AbortSignal.timeout(5000) });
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
    const tracker = attachTracker(page, url);
    const dialog: DialogLog = { answer: "dismiss", seen: null };
    page.on("dialog", (d) => {
      dialog.seen = { type: d.type(), message: d.message(), accepted: dialog.answer === "accept" };
      void (dialog.answer === "accept" ? d.accept() : d.dismiss());
    });
    const opened = tracker.mark();
    await page.goto(saved?.url ?? url.href);
    await settle(tracker, opened, "none");
    const results: StepResult[] = [];
    try {
      for (const [i, command] of steps.entries()) {
        const answersDialog = command.name === "confirm" || command.name === "dismiss";
        if (!answersDialog) {
          dialog.answer = steps[i + 1]?.name === "confirm" ? "accept" : "dismiss";
          dialog.seen = null;
        }
        blocked.length = 0;
        secrets.push(...(await scanFields(page).catch(() => ({ scrub: [] }))).scrub);
        const earlier = await drain(tracker);
        let result = earlier.ok
          ? await step(page, command, { base: url, access, secrets, dialog, tracker }).catch((err: Error) => fail(err.message.split("\n")[0], command.name, { url: page.url() }))
          : fail(earlier.error, command.name, { writes: earlier.writes, url: page.url() });
        if (!sameOrigin(page.url(), url)) result = fail(`left the target origin (${new URL(page.url()).origin})`, command.name);
        if (!answersDialog && dialog.seen) result = { ...result, dialog: dialog.seen };
        if (blocked.length > 0) result = { ...result, blocked: [...blocked] };
        results.push(result);
        secrets.push(...(await scanFields(page).catch(() => ({ scrub: [] }))).scrub);
        if (!result.ok) break;
      }
      const final = await drain(tracker);
      const last = results.at(-1);
      if (!final.ok && last?.ok) results[results.length - 1] = fail(final.error, last.command, { writes: final.writes, url: page.url() });
    } finally {
      const last = sameOrigin(page.url(), url) ? page.url() : url.href;
      saveState(file, { origin: url.origin, url: last, storage: await context.storageState() }, secrets);
    }
    return combine(results);
  } finally {
    await browser.close();
    await proxy.close();
  }
}
