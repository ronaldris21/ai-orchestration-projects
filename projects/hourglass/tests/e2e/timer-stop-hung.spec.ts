// CLK-354: a Stop that gets no answer has failed, and nothing sends it later. Each test holds a request and never, or only
// much later, lets it through.
import type { Page, Request, Route } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";

const WORK = "Left running over a bad line";
/** The product gives a Stop 10 s to answer; the rest is room for the page to say so. */
const GAVE_UP = { timeout: 15_000 };

const bar = (page: Page) => page.getByTestId("timer-bar");
const stopButton = (page: Page) => bar(page).getByRole("button", { name: "Stop" });
const chip = (page: Page) => page.getByTestId("header-timer");
const chipStop = (page: Page) => chip(page).getByRole("button", { name: "Stop timer" });
const unanswered = (page: Page) => page.getByTestId("timer-toast").filter({ hasText: "Couldn't reach the server" });
const stopCookies = async (page: Page) => (await page.context().cookies()).filter((c) => c.name === "hourglass-stopping");

const isStop = (r: Request, id: string) => r.method() === "POST" && new RegExp(`^\\["${id}"(,\\d+)?\\]$`).test(r.postData() ?? "");
const isRead = (r: Request) => r.method() === "POST" && r.postData() === "[]";

async function seedRunning(db: postgres.Sql, workspace: Workspace): Promise<string> {
  const [row] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, description, started_at)
    values (${workspace.id}, ${workspace.userId}, ${WORK}, date_trunc('second', now()) - interval '1 hour') returning id`;
  return row!.id;
}

const entries = (db: postgres.Sql, workspace: Workspace) =>
  db<{ description: string; ended: Date | null }[]>`select description, ended_at as ended from time_entries where workspace_id = ${workspace.id}`;

/** Holds the first request `matches` picks, on either page with a timer. Everything else goes to the server. */
async function hold(page: Page, matches: (r: Request) => boolean) {
  const held: { route?: Route } = {};
  await page.route("**/{tracker,tags}", (route) => {
    if (held.route || !matches(route.request())) return route.fallback();
    held.route = route;
  });
  return { held, sent: () => expect.poll(() => held.route !== undefined).toBe(true) };
}

/** A second tab that has shown the timer running since before the press. */
async function secondTab(page: Page, path: string, shown: (other: Page) => ReturnType<typeof stopButton>) {
  const other = await page.context().newPage();
  await other.goto(path);
  await expect(shown(other)).toBeEnabled();
  return other;
}

const surfaces = [
  { name: "tracker", path: "/tracker", button: stopButton, said: unanswered },
  { name: "header", path: "/tags", button: chipStop, said: (page: Page) => page.getByTestId("header-timer-notice") },
] as const;

for (const { name, path, button, said } of surfaces) {
  test(`${name}: a Stop with no answer is not sent when a second tab reloads; only a new press stops`, async ({ page, db, workspace }) => {
    const id = await seedRunning(db, workspace);
    const other = await secondTab(page, path, button);
    await page.goto(path);
    const stop = await hold(page, (r) => isStop(r, id));
    await button(page).click();
    await stop.sent();
    await expect(said(page)).toBeVisible(GAVE_UP);
    await expect.poll(() => stopCookies(page)).toEqual([]);

    let sends = 0;
    other.on("request", (r) => void (isStop(r, id) && sends++));
    await other.reload();
    await expect(button(other)).toBeEnabled();
    expect(sends).toBe(0);
    expect((await entries(db, workspace))[0]!.ended).toBeNull();

    await button(other).click();
    await expect.poll(async () => (await entries(db, workspace))[0]!.ended).not.toBeNull();
  });

  test(`${name}: after a Stop with no answer, pressing it again in the same tab stops the timer`, async ({ page, db, workspace }) => {
    const id = await seedRunning(db, workspace);
    await page.goto(path);
    const stop = await hold(page, (r) => isStop(r, id));
    await button(page).click();
    await stop.sent();
    await expect(said(page)).toBeVisible(GAVE_UP);

    await button(page).click();
    await expect.poll(async () => (await entries(db, workspace))[0]!.ended).not.toBeNull();
    expect(await entries(db, workspace)).toHaveLength(1);
  });
}

test("a Stop that reached the server and was answered late ends the entry once, at the press", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tracker");
  const stop = await hold(page, (r) => isStop(r, id));
  let sends = 0;
  page.on("request", (r) => void (isStop(r, id) && sends++));
  await stopButton(page).click();
  await stop.sent();
  const answer = await stop.held.route!.fetch();
  const [saved] = await entries(db, workspace);
  expect(saved!.ended).not.toBeNull();

  await expect(unanswered(page)).toBeVisible(GAVE_UP);
  await stop.held.route!.fulfill({ response: answer });
  await expect(bar(page)).toHaveAttribute("data-state", "idle");
  await expect(page.getByTestId("timer-still-running")).toHaveCount(0);
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  expect(await entries(db, workspace)).toEqual([saved]);
  expect(sends).toBe(1);
});

test("a Stop waiting behind a request with no answer is refused once it has failed, and the timer runs on", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tracker");
  await expect(stopButton(page)).toBeEnabled();
  // The tab reads the timer when it gets focus; the Stop waits its turn behind that read.
  const read = await hold(page, isRead);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await read.sent();
  const stopAnswered = page.waitForResponse((r) => isStop(r.request(), id), GAVE_UP);
  await stopButton(page).click();

  await expect(unanswered(page)).toBeVisible(GAVE_UP);
  await stopAnswered;
  await expect(stopButton(page)).toBeEnabled();
  expect((await entries(db, workspace))[0]!.ended).toBeNull();
});

test("a Stop waiting behind a description save with no answer does not end the timer when the save gets through", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tracker");
  await expect(stopButton(page)).toBeEnabled();
  const save = await hold(page, (r) => r.method() === "POST" && (r.postData() ?? "").includes("Renamed just before Stop"));
  await bar(page).getByPlaceholder("What are you working on?").fill("Renamed just before Stop");
  await stopButton(page).click();
  await save.sent();
  await expect(unanswered(page)).toBeVisible(GAVE_UP);

  const stopAnswered = page.waitForResponse((r) => isStop(r.request(), id));
  await save.held.route!.continue();
  await stopAnswered;
  await expect(stopButton(page)).toBeEnabled();
  expect(await entries(db, workspace)).toEqual([{ description: "Renamed just before Stop", ended: null }]);
});

test("header: going to another page right after Stop does not get the delivered Stop called failed", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tags");
  const stop = await hold(page, (r) => isStop(r, id));
  await chipStop(page).click();
  await stop.sent();
  // Delivered, and its answer not yet back when the user moves on.
  await stop.held.route!.fetch();
  const readOnArrival = page.waitForResponse((r) => isRead(r.request()));
  await page.getByTestId("sidebar").getByRole("link", { name: "Projects", exact: true }).click();
  await expect(page).toHaveURL(/\/projects/);
  await readOnArrival;
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="header-timer-notice"]')) Object.assign(window, { saidFailed: true });
    }).observe(document.body, { subtree: true, childList: true });
  });
  // The limit passes, and the header reads the timer once more.
  await (await page.waitForRequest(isRead, GAVE_UP)).response();
  await expect(chip(page)).toHaveCount(0);
  expect(await page.evaluate(() => "saidFailed" in window)).toBe(false);
});
