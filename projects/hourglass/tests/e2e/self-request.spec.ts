import { randomBytes } from "node:crypto";
import { request } from "node:http";
import { connect, createServer, type Server, type Socket } from "node:net";
import type { Page } from "@playwright/test";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { logIn } from "./helpers";
import { ELSEWHERE, secondWorkspace } from "./workspace-tabs";
import { SELF_HEADER } from "../../src/lib/self-request";
import { CI_E2E_SERVER } from "../../scripts/lib/e2e-server";
import { claimPort, type PortClaim } from "../../scripts/lib/ports";
import { type RunningServer, startStandalone } from "../../scripts/lib/server";

// CLK-493: a redirect after an action changes the page in place, also where the app listens on another port than the
// one people open. This server is set up like production in its container: configured under a name of its own and a
// published port, which a small TCP forward here passes on to the port it listens on.
test.describe.configure({ mode: "default" });
// Plain answers, so that what the server sends can be read on the way.
test.use({ ...SIGNED_OUT, extraHTTPHeaders: { "accept-encoding": "identity" } });

const databaseUrl = process.env.E2E_APP_DATABASE_URL ?? "";
const NAME = `self-${randomBytes(3).toString("hex")}.localhost`;

type Forward = { server: Server; sockets: Set<Socket>; sent: Buffer[] };

/** Passes every connection on `from` to `to`, and keeps what comes back. */
async function forward(from: number, to: number): Promise<Forward> {
  const sockets = new Set<Socket>();
  const sent: Buffer[] = [];
  const server = createServer((outer) => {
    const inner = connect({ host: "127.0.0.1", port: to });
    inner.on("data", (chunk) => sent.push(chunk));
    for (const [socket, other] of [[outer, inner], [inner, outer]] as const) {
      sockets.add(socket);
      socket.on("error", () => other.destroy());
      socket.on("close", () => (sockets.delete(socket), other.destroy()));
      socket.pipe(other);
    }
  });
  await new Promise<void>((resolve) => server.listen(from, "127.0.0.1", resolve));
  return { server, sockets, sent };
}

let published: PortClaim;
let app: RunningServer;
let way: Forward;

test.beforeAll(async () => {
  published = await claimPort();
  app = await startStandalone({ databaseUrl, sharedDatabase: true, ...CI_E2E_SERVER, host: NAME, publishedPort: published.port, quiet: true });
  way = await forward(published.port, app.port);
});

test.beforeEach(() => void (way.sent.length = 0));

test.afterAll(async () => {
  for (const socket of way?.sockets ?? []) socket.destroy();
  if (way) await new Promise((resolve) => way.server.close(resolve));
  await app?.stop();
  await published?.release();
});

/** Marks the document on screen: a page that is loaded again has lost it. */
const mark = (page: Page) => page.evaluate(() => void Object.assign(window, { sameDocument: true }));
const sameDocument = (page: Page) => page.evaluate(() => "sameDocument" in window);
const switcher = (page: Page) => page.getByTestId("topbar").getByTestId("workspace-switcher").locator("summary");
const actionAnswer = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers());

async function openLogin(page: Page) {
  await page.goto(`${app.url}/login`);
  await mark(page);
}

/** Nothing the server sent or printed in this test tells how it knows itself. */
function expectNothingTold() {
  const sent = Buffer.concat(way.sent).toString("latin1").toLowerCase();
  expect(sent, "the answers can be read").toContain("<!doctype html>");
  expect(sent.includes(SELF_HEADER), "in an answer").toBe(false);
  expect(app.output().toLowerCase().includes(SELF_HEADER), "in the log").toBe(false);
}

test("logging in and switching workspace keep the document, and the focus is on the switcher", async ({ page, db, account, workspace }) => {
  await secondWorkspace(db, workspace);
  await openLogin(page);
  const loggedIn = actionAnswer(page);
  await logIn(page, account.email);
  expect((await loggedIn).headers()["content-type"]).toContain("text/x-component");
  await expect(page).toHaveURL(`${app.url}/tracker`);
  await expect(switcher(page)).toBeVisible();
  expect(await sameDocument(page), "after the login").toBe(true);

  await page.goto(`${app.url}/tags`);
  await mark(page);
  await switcher(page).press("Enter");
  const switched = actionAnswer(page);
  await page.getByRole("menuitem", { name: ELSEWHERE }).press("Enter");
  expect((await switched).headers()["content-type"]).toContain("text/x-component");
  await expect(page).toHaveURL(`${app.url}/tracker`);
  await expect(page.getByTestId("topbar").getByTestId("workspace-name")).toHaveText(ELSEWHERE);
  await expect(switcher(page)).toBeFocused();
  expect(await sameDocument(page), "after the switch").toBe(true);
  expectNothingTold();
});

test("a switch on a session that has ended shows the login page", async ({ page, db, account, workspace }) => {
  await secondWorkspace(db, workspace);
  await openLogin(page);
  await logIn(page, account.email);
  await expect(page).toHaveURL(`${app.url}/tracker`);
  await switcher(page).click();
  // Ended elsewhere: the cookie is still sent, and the session it names is gone.
  const [cookie] = (await page.context().cookies()).filter((c) => c.name.includes("session_token"));
  await db`delete from session where token = ${decodeURIComponent(cookie!.value).split(".")[0]!}`;
  await page.getByRole("menuitem", { name: ELSEWHERE }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  await expect(page.getByTestId("topbar")).toHaveCount(0);
  await page.goto(`${app.url}/tracker`);
  await expect(page).toHaveURL(/\/login/);
  expectNothingTold();
});

type Answer = { status: number; location: string | undefined; names: string[]; body: string };

/** Raw node:http on the published port, because a browser and `fetch` choose the Host themselves. */
function ask(method: string, headers: Record<string, string | string[]>): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: published.port, method, path: "/tracker", headers: { ...headers, ...(method === "POST" ? { "content-length": "0" } : {}) } }, (res) => {
      let body = "";
      res.on("data", (chunk: Buffer) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, names: Object.keys(res.headers), body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("a request from outside under another host is answered as before, whatever it says about itself", async ({ page, account, workspace }) => {
  void workspace;
  await openLogin(page);
  await logIn(page, account.email);
  await expect(page).toHaveURL(`${app.url}/tracker`);
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  expect((await ask("GET", { host: new URL(app.url).host, cookie })).status, "the cookie is a session").toBe(200);

  const guess = randomBytes(32).toString("hex");
  const keys: Record<string, Record<string, string | string[]>> = {
    "no key": {},
    "an empty key": { [SELF_HEADER]: "" },
    "a guess": { [SELF_HEADER]: guess },
    "the header twice": { [SELF_HEADER]: [guess, guess] },
  };
  const inner = `127.0.0.1:${app.port}`;
  const claims: Record<string, string>[] = [
    {},
    { "x-forwarded-host": inner },
    { "x-forwarded-for": "127.0.0.1" },
    { forwarded: `for=127.0.0.1;host=${inner}` },
    { rsc: "1" },
    { "x-action-forwarded": "1" },
  ];
  const sessions: Record<string, Record<string, string>> = { "signed out": {}, "signed in": { cookie } };
  const wrong: string[] = [];
  let asked = 0;
  for (const name of ["localhost", "127.0.0.1", "[::1]", "rebind.example"]) {
    for (const [key, keyHeader] of Object.entries(keys)) {
      for (const claim of claims) {
        for (const [who, session] of Object.entries(sessions)) {
          for (const method of ["GET", "POST"]) {
            const answer = await ask(method, { host: `${name}:${app.port}`, ...keyHeader, ...claim, ...session });
            const sentToName = method === "GET" && name !== "rebind.example";
            const asBefore = sentToName
              ? answer.status === 307 && answer.location === `${app.url}/tracker`
              : answer.status === 421 && answer.body === "Misdirected Request";
            if (!asBefore || answer.names.includes(SELF_HEADER)) wrong.push(`${method} ${name}, ${key}, ${JSON.stringify(claim)}, ${who}: ${answer.status}`);
            asked++;
          }
        }
      }
    }
  }
  expect(wrong).toEqual([]);
  expect(asked).toBe(384);
});
