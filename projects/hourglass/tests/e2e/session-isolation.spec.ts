import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { Browser, BrowserContext } from "@playwright/test";
import { SIGNED_OUT, expect, test } from "./fixtures/account";
import { logIn } from "./helpers";
import { CI_E2E_SERVER } from "../../scripts/lib/e2e-server";
import { claimPort, type PortClaim } from "../../scripts/lib/ports";
import { type RunningServer, startStandalone } from "../../scripts/lib/server";

// CLK-181: a session stays inside its environment. Browsers scope cookies by host name, never by port, so a server
// on another port of the same host sees (and can set) every cookie of that host. Server A is configured under a name
// of its own (`iso-<hex>.localhost`, the way production is), so its cookie goes only to that name.
test.describe.configure({ mode: "default" });

const databaseUrl = process.env.E2E_APP_DATABASE_URL ?? "";
const NAME = `iso-${randomBytes(3).toString("hex")}.localhost`;

type Echo = { port: number; seen: string[]; stop: () => Promise<void> };

/** Records the Cookie header of every request, and answers with `setCookie` headers when given. */
async function startEcho(setCookie: string[]): Promise<Echo & { claim: PortClaim }> {
  const claim = await claimPort();
  const seen: string[] = [];
  const server: Server = createServer((req, res) => {
    seen.push(String(req.headers.cookie ?? ""));
    res.setHeader("set-cookie", setCookie);
    res.setHeader("content-type", "text/html");
    res.end("<title>echo</title>");
  });
  await new Promise<void>((resolve) => server.listen(claim.port, "127.0.0.1", resolve));
  return {
    port: claim.port,
    seen,
    claim,
    stop: async () => {
      await new Promise((r) => server.close(r));
      await claim.release();
    },
  };
}

let named: RunningServer;
let plain: RunningServer;
let preview: RunningServer;
let echo: Echo;

test.beforeAll(async () => {
  named = await startStandalone({ databaseUrl, sharedDatabase: true, ...CI_E2E_SERVER, host: NAME, quiet: true });
  plain = await startStandalone({ databaseUrl, sharedDatabase: true, ...CI_E2E_SERVER, quiet: true });
  preview = await startStandalone({ databaseUrl, sharedDatabase: true, appEnv: "preview", rateLimitProfile: "e2e", quiet: true });
  echo = await startEcho(["hourglass-e2e.session_token=forged; Path=/", "hourglass.session_token=forged; Path=/"]);
});

test.afterAll(async () => {
  await Promise.all([named?.stop(), plain?.stop(), preview?.stop(), echo?.stop()]);
});

async function signedInOn(browser: Browser, server: RunningServer, email: string): Promise<BrowserContext> {
  const context = await browser.newContext(SIGNED_OUT);
  const page = await context.newPage();
  await page.goto(`${server.url}/login`);
  await logIn(page, email);
  await expect(page).toHaveURL(/\/tracker$/);
  return context;
}

const sessionCookies = (context: BrowserContext, url: string) => context.cookies(url).then((all) => all.filter((c) => c.name.startsWith("hourglass")));

test("T1: after a login on server A, a server on another port of the same machine receives no session cookie", async ({ browser, account }) => {
  const context = await signedInOn(browser, named, account.email);
  expect(await sessionCookies(context, named.url), "A set its session cookie").not.toEqual([]);
  const page = await context.newPage();
  for (const host of ["127.0.0.1", "localhost"]) await page.goto(`http://${host}:${echo.port}/`);
  expect(echo.seen).toHaveLength(2);
  expect(echo.seen.filter((cookie) => cookie.includes("hourglass"))).toEqual([]);
  await context.close();
});

test("T2: another server's Set-Cookie for the same names does not replace A's session", async ({ browser, account }) => {
  const context = await signedInOn(browser, named, account.email);
  const page = await context.newPage();
  for (const host of ["127.0.0.1", "localhost"]) await page.goto(`http://${host}:${echo.port}/`);
  await page.goto(`${named.url}/profile`);
  await expect(page.getByLabel("Email")).toHaveValue(account.email);
  await context.close();
});

test("T3: a server reached under another server's name answers 421 and sets nothing", async ({ browser, account }) => {
  const context = await signedInOn(browser, named, account.email);
  const before = await sessionCookies(context, named.url);
  const page = await context.newPage();
  const response = await page.goto(`http://${NAME}:${plain.port}/login`);
  expect(response?.status()).toBe(421);
  expect(Object.keys(await response!.allHeaders())).not.toContain("set-cookie");
  expect(await sessionCookies(context, named.url)).toEqual(before);
  await context.close();
});

test("T3b: a request on the loopback literal goes to the configured name, and no cookie lands on the literal", async ({ browser, account }) => {
  const context = await browser.newContext(SIGNED_OUT);
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${named.port}/login`);
  await expect(page).toHaveURL(`${named.url}/login`);
  await logIn(page, account.email);
  await expect(page).toHaveURL(/\/tracker$/);
  expect(await sessionCookies(context, `http://127.0.0.1:${named.port}`)).toEqual([]);
  await context.close();
});

test("T4: two environments on the same host keep their own sessions side by side", async ({ browser, account }) => {
  const context = await signedInOn(browser, plain, account.email);
  const other = await context.newPage();
  await other.goto(`${preview.url}/login`);
  await logIn(other, account.email);
  await expect(other).toHaveURL(/\/tracker$/);
  for (const server of [plain, preview]) {
    const page = await context.newPage();
    await page.goto(`${server.url}/tracker`);
    await expect(page, `still signed in on ${server.url}`).toHaveURL(/\/tracker$/);
  }
  await context.close();
});
