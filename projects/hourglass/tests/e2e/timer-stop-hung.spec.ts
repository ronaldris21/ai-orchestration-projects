// CLK-354: a Stop that gets no answer has failed, and nothing applies it later. Each test holds a request and never, or
// only much later, lets it through.
import type { Page, Request, Route } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { comeBack, dbClock, isStopOf, serverTimePasses, stopCookies, watchFor } from "./helpers";

const WORK = "Left running over a bad line";
const NEXT = "Started in the other tab";
/** The product gives a Stop 10 s to answer; the rest is room for the page to say so. */
const GAVE_UP = { timeout: 15_000 };
/** It waits up to 3 s for its own edits first; the rest is room for a busy machine. */
const EDITS_WAITED_FOR = { timeout: 8_000 };

const bar = (page: Page) => page.getByTestId("timer-bar");
const description = (page: Page) => bar(page).getByPlaceholder("What are you working on?");
const stopButton = (page: Page) => bar(page).getByRole("button", { name: "Stop" });
const startButton = (page: Page) => bar(page).getByRole("button", { name: "Start", exact: true }); // not "Edit start time"
const toast = (page: Page) => page.getByTestId("timer-toast");
const chip = (page: Page) => page.getByTestId("header-timer");
const chipStop = (page: Page) => chip(page).getByRole("button", { name: "Stop timer" });
const notice = (page: Page) => page.getByTestId("header-timer-notice");
const NO_ANSWER = "No answer from the server, so your timer may still be running. Press Stop again.";
const isRead = (r: Request) => r.method() === "POST" && r.postData() === "[]";

async function seedRunning(db: postgres.Sql, workspace: Workspace): Promise<string> {
  const [row] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, description, started_at)
    values (${workspace.id}, ${workspace.userId}, ${WORK}, date_trunc('second', now()) - interval '1 hour') returning id`;
  return row!.id;
}

const entries = (db: postgres.Sql, workspace: Workspace) =>
  db<{ description: string; ended: Date | null }[]>`select description, ended_at as ended from time_entries where workspace_id = ${workspace.id} order by started_at`;
const ended = async (db: postgres.Sql, workspace: Workspace) => (await entries(db, workspace))[0]!.ended;

/** Holds the first request `matches` picks, on any page with a timer. Everything else goes on. */
async function hold(page: Page, matches: (r: Request) => boolean) {
  const held: { route?: Route } = {};
  await page.route("**/{tracker,tags,tracker/stop}", (route) => {
    if (held.route || !matches(route.request())) return route.fallback();
    held.route = route;
  });
  return { held, sent: (within?: { timeout: number }) => expect.poll(() => held.route !== undefined, within).toBe(true) };
}

/** What the network does with a request the browser has given up on: it can still arrive. */
async function deliver(page: Page, route: Route) {
  const request = route.request();
  return page.request.post(request.url(), { headers: await request.allHeaders(), data: request.postData()! });
}

/** A second tab that has shown the timer running since before the press. */
async function secondTab(page: Page, path: string, shown: (other: Page) => ReturnType<typeof stopButton>) {
  const other = await page.context().newPage();
  await other.goto(path);
  await expect(shown(other)).toBeEnabled();
  return other;
}

const surfaces = [
  { name: "tracker", path: "/tracker", button: stopButton, said: toast },
  { name: "header", path: "/tags", button: chipStop, said: notice },
] as const;

for (const { name, path, button, said } of surfaces) {
  test(`${name}: a Stop with no answer is not sent when a second tab reloads; only a new press stops`, async ({ page, db, workspace }) => {
    const id = await seedRunning(db, workspace);
    const other = await secondTab(page, path, button);
    await page.goto(path);
    const stop = await hold(page, (r) => isStopOf(r, id));
    await button(page).click();
    await stop.sent();
    await expect(said(page)).toHaveText(NO_ANSWER, GAVE_UP);
    await expect.poll(() => stopCookies(page)).toEqual([]);

    let sends = 0;
    other.on("request", (r) => void (isStopOf(r, id) && sends++));
    await other.reload();
    await expect(button(other)).toBeEnabled();
    expect(sends).toBe(0);
    expect(await ended(db, workspace)).toBeNull();

    await button(other).click();
    await expect.poll(() => ended(db, workspace)).not.toBeNull();
  });

  test(`${name}: after a Stop with no answer, pressing it again in the same tab stops the timer`, async ({ page, db, workspace }) => {
    const id = await seedRunning(db, workspace);
    await page.goto(path);
    const stop = await hold(page, (r) => isStopOf(r, id));
    await button(page).click();
    await stop.sent();
    await expect(said(page)).toHaveText(NO_ANSWER, GAVE_UP);

    await button(page).click();
    await expect.poll(() => ended(db, workspace)).not.toBeNull();
    expect(await entries(db, workspace)).toHaveLength(1);
  });

  test(`${name}: a Stop pressed while signed out says so and leaves the timer`, async ({ page, db, workspace }) => {
    await seedRunning(db, workspace);
    await page.goto(path);
    await expect(button(page)).toBeEnabled();
    await page.context().clearCookies({ name: /session/ });
    await button(page).click();
    await expect(said(page)).toHaveText("You're signed out, so Stop did nothing. Log in in a new tab, then press Stop again.");
    expect(await ended(db, workspace)).toBeNull();
  });
}

test("a Stop delivered after the browser gave up on it changes nothing", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tracker");
  const stop = await hold(page, (r) => isStopOf(r, id));
  await stopButton(page).click();
  await stop.sent();
  await expect(toast(page)).toHaveText(NO_ANSWER, GAVE_UP);

  expect(await (await deliver(page, stop.held.route!)).json()).toMatchObject({ ok: false, code: "late" });
  expect(await entries(db, workspace)).toEqual([{ description: WORK, ended: null }]);
  await expect(stopButton(page)).toBeEnabled();
});

test("a Stop delivered after another tab started a new timer changes neither entry", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  const other = await secondTab(page, "/tracker", stopButton);
  await page.goto("/tracker");
  const stop = await hold(page, (r) => isStopOf(r, id));
  await stopButton(page).click();
  await stop.sent();
  await expect(toast(page)).toHaveText(NO_ANSWER, GAVE_UP);

  await stopButton(other).click();
  await expect(toast(other)).toContainText("Saved");
  await description(other).fill(NEXT);
  await startButton(other).click();
  await expect(bar(other)).toHaveAttribute("aria-busy", "false");
  await expect(stopButton(other)).toBeEnabled();
  const before = await entries(db, workspace);
  expect(before).toEqual([{ description: WORK, ended: expect.any(Date) }, { description: NEXT, ended: null }]);
  await deliver(page, stop.held.route!);
  expect(await entries(db, workspace)).toEqual(before);
});

test("a Stop the server took, with only its answer lost, ends the entry once, at the press", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tracker");
  const stop = await hold(page, (r) => isStopOf(r, id));
  let sends = 0;
  page.on("request", (r) => void (isStopOf(r, id) && sends++));
  await stopButton(page).click();
  await stop.sent();
  await stop.held.route!.fetch();
  const [saved] = await entries(db, workspace);
  expect(saved!.ended).not.toBeNull();

  // The bar gives up, reads the timer, and takes back both its copy of it and what it said.
  await expect.poll(() => stopCookies(page), GAVE_UP).toEqual([]);
  await expect(bar(page)).toHaveAttribute("data-state", "idle");
  await expect(toast(page)).toHaveCount(0);
  await expect(page.getByTestId("timer-still-running")).toHaveCount(0);
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  expect(await entries(db, workspace)).toEqual([saved]);
  expect(sends).toBe(1);
});

test("Stop does not wait behind a read with no answer", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace);
  await page.goto("/tracker");
  await expect(stopButton(page)).toBeEnabled();
  const read = await hold(page, isRead);
  await comeBack(page);
  await read.sent();
  await stopButton(page).click();
  await expect(toast(page)).toContainText("Saved");
  expect(await ended(db, workspace)).not.toBeNull();
});

test("Stop waits 3 s for a description save with no answer, then saves that text and the end itself", async ({ page, db, workspace }) => {
  const RENAMED = "Renamed just before Stop";
  const id = await seedRunning(db, workspace);
  await page.goto("/tracker");
  await expect(stopButton(page)).toBeEnabled();
  const save = await hold(page, (r) => !isStopOf(r, id) && r.method() === "POST" && (r.postData() ?? "").includes(RENAMED));
  await description(page).fill(RENAMED);
  await description(page).blur();
  await save.sent();
  const pressed = await dbClock(db);
  await stopButton(page).click();
  await expect(toast(page)).toContainText("Saved", EDITS_WAITED_FOR);
  expect(await dbClock(db)).toBeGreaterThan(pressed + 2_500);
  const [entry] = await entries(db, workspace);
  expect(entry!.description).toBe(RENAMED);
  expect(Math.abs(entry!.ended!.getTime() - pressed)).toBeLessThan(2_000);

  // The held save is refused now, and there is nothing to say: Stop has saved its text.
  const answered = page.waitForResponse((r) => r.request() === save.held.route!.request());
  await save.held.route!.continue();
  await answered;
  await expect(startButton(page)).toBeEnabled();
  await expect(toast(page).filter({ hasText: /wasn't saved|already stopped/ })).toHaveCount(0);
});

const PROJECT = "Picked at the last moment";
/** Picks a project for the running timer, with that save held. */
async function pickHeld(page: Page, db: postgres.Sql, workspace: Workspace) {
  const [project] = await db<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspace.id}, ${PROJECT}, '#2563eb') returning id`;
  const id = await seedRunning(db, workspace);
  await page.goto("/tracker");
  await expect(stopButton(page)).toBeEnabled();
  const pick = await hold(page, (r) => r.method() === "POST" && (r.postData() ?? "").includes(project!.id));
  const order: string[] = [];
  page.on("request", (r) => void (isStopOf(r, id) && order.push("Stop sent")));
  page.on("response", (r) => void (r.request() === pick.held.route?.request() && order.push("pick answered")));
  await bar(page).getByRole("button", { name: /project/i }).click();
  await page.getByRole("option", { name: PROJECT, exact: true }).click();
  await page.keyboard.press("Escape");
  await pick.sent();
  const projectOf = async () => (await db<{ project: string | null }[]>`select project_id as project from time_entries where id = ${id}`)[0]!.project;
  return { pick, order, projectOf, projectId: project!.id };
}

test("Stop pressed right after picking a project does not overtake the pick", async ({ page, db, workspace }) => {
  const { pick, order, projectOf, projectId } = await pickHeld(page, db, workspace);
  await stopButton(page).click();
  await pick.held.route!.continue();
  await expect(toast(page)).toContainText("Saved");
  expect(order).toEqual(["pick answered", "Stop sent"]);
  expect(await projectOf()).toBe(projectId);
  expect(await ended(db, workspace)).not.toBeNull();
});

test("a pick that reaches the server only after the Stop is said to be lost", async ({ page, db, workspace }) => {
  const { pick, projectOf } = await pickHeld(page, db, workspace);
  await stopButton(page).click();
  await expect(toast(page)).toContainText("Saved", EDITS_WAITED_FOR);
  await pick.held.route!.continue();
  await expect(toast(page)).toHaveText("Your last change wasn't saved: the timer had already stopped. Edit the entry in the list.");
  expect(await projectOf()).toBeNull();
});

test("a description typed after a failed Stop, and refused because another tab stopped the timer, is said to be lost", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tracker");
  const stop = await hold(page, (r) => isStopOf(r, id));
  await stopButton(page).click();
  await stop.sent();
  await stop.held.route!.abort();
  await expect(toast(page)).toHaveText(NO_ANSWER);
  await expect(stopButton(page)).toBeEnabled();
  const save = await hold(page, (r) => r.method() === "POST" && (r.postData() ?? "").includes("Typed after it"));
  await description(page).fill("Typed after it");
  await description(page).blur();
  await save.sent();
  await db`update time_entries set ended_at = started_at + interval '1 minute', duration_seconds = 60 where id = ${id}`;
  await save.held.route!.continue();
  await expect(toast(page)).toContainText("already stopped");
});

test("a failed Stop leaves the newer press of another tab alone, and that one is sent again", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  const other = await secondTab(page, "/tracker", stopButton);
  await page.goto("/tracker");
  const mine = await hold(page, (r) => isStopOf(r, id));
  const theirs = await hold(other, (r) => isStopOf(r, id));
  await stopButton(page).click();
  await mine.sent();
  await serverTimePasses(db, await dbClock(db), 5_000); // between the two presses, and well before the first gives up
  const pressed = await dbClock(db);
  await stopButton(other).click();
  await theirs.sent();
  const cookie = await stopCookies(page);

  await expect(toast(page)).toHaveText(NO_ANSWER, GAVE_UP);
  expect(await stopCookies(page)).toEqual(cookie);
  await other.reload();
  await expect.poll(() => ended(db, workspace)).not.toBeNull();
  expect(Math.abs((await ended(db, workspace))!.getTime() - pressed)).toBeLessThan(2_500);
});

test("a browser clock an hour off: one press stops the timer, at the right time", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tracker");
  await expect(stopButton(page)).toBeEnabled();
  let sends = 0;
  page.on("request", (r) => void (isStopOf(r, id) && sends++));
  await page.clock.setSystemTime(Date.now() + 3_600_000);
  let answers = 0;
  const second = page.waitForResponse((r) => isStopOf(r.request(), id) && ++answers === 2);
  const pressed = await dbClock(db);
  await stopButton(page).click();
  expect(await (await second).json()).toMatchObject({ ok: true });
  await expect(toast(page)).toContainText("Saved");
  expect(sends).toBe(2); // refused as late, corrected by the server's clock, sent once more
  expect(Math.abs((await ended(db, workspace))!.getTime() - pressed)).toBeLessThan(2_500);
});

test("header: a page change under way when a Stop gives up still arrives", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  // A page that is slow and was not prefetched: the click waits for it.
  let release!: () => void;
  const slow = new Promise<void>((r) => (release = r));
  let asked = false;
  await page.route(/\/projects(\?|$)/, async (route) => {
    if (Object.keys(route.request().headers()).some((h) => h.startsWith("next-router-") && h.includes("prefetch"))) return route.abort();
    asked = true;
    await slow;
    await route.continue();
  });
  await page.goto("/tags");
  const stop = await hold(page, (r) => isStopOf(r, id));
  await chipStop(page).click();
  await stop.sent();
  await page.getByTestId("sidebar").getByRole("link", { name: "Projects", exact: true }).click();
  await expect.poll(() => asked).toBe(true);
  await expect(notice(page)).toHaveText(NO_ANSWER, GAVE_UP);
  release();
  await expect(page).toHaveURL(/\/projects/);
  await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
});

test("header: another save under way when a Stop gives up still shows its result", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tags");
  const save = await hold(page, (r) => !isStopOf(r, id) && (r.postData() ?? "").includes("slow-tag"));
  await page.getByLabel("New tag name").fill("slow-tag");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await save.sent();
  await hold(page, (r) => isStopOf(r, id));
  await chipStop(page).click();
  await expect(notice(page)).toHaveText(NO_ANSWER, GAVE_UP);
  await save.held.route!.continue();
  await expect(page.getByTestId("tag-row")).toContainText("slow-tag");
});

test("header: going to another page right after Stop does not get the delivered Stop called failed", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tags");
  const stop = await hold(page, (r) => isStopOf(r, id));
  await chipStop(page).click();
  await stop.sent();
  // Delivered, and its answer not yet back when the user moves on. It says it was sent now: a slow page load leaves the
  // page's idea of the server's clock behind, and with the time it was held the server could rightly call it late.
  const { route } = stop.held;
  const delivered = await route!.fetch({ postData: { ...(route!.request().postDataJSON() as object), sentAt: Date.now() } });
  expect(await delivered.json()).toMatchObject({ ok: true });
  const readOnArrival = page.waitForResponse((r) => isRead(r.request()));
  await page.getByTestId("sidebar").getByRole("link", { name: "Projects", exact: true }).click();
  await expect(page).toHaveURL(/\/projects/);
  await readOnArrival;
  const saidFailed = await watchFor(page, '[data-testid="header-timer-notice"]');
  // The limit passes, and the header reads the timer once more.
  await (await page.waitForRequest(isRead, GAVE_UP)).response();
  await expect(chip(page)).toHaveCount(0);
  expect(await saidFailed()).toBe(false);
});
