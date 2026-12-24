// CLK-93: a reload right after Stop can be rendered before the stop commits, or can cut the stop off before it is sent.
// Each test holds a request to force one of those orders, so nothing here depends on timing.
import type { Page, Request, Route } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";

const OLD = "Stopped before the reload";
const NEW = "Started right after it";

const bar = (page: Page) => page.getByTestId("timer-bar");
const description = (page: Page) => bar(page).getByPlaceholder("What are you working on?");
const startButton = (page: Page) => bar(page).getByRole("button", { name: "Start" });
const stopButton = (page: Page) => bar(page).getByRole("button", { name: "Stop" });

async function confirmedRunning(page: Page) {
  await expect(stopButton(page)).toBeVisible();
  await expect(bar(page)).toHaveAttribute("aria-busy", "false");
}

const entries = (db: postgres.Sql, workspace: Workspace) =>
  db<{ id: string; description: string; running: boolean }[]>`
    select id, description, ended_at is null as running from time_entries where workspace_id = ${workspace.id} order by created_at, started_at`;

const oneRunningAfterTheOld = [
  { description: OLD, running: false },
  { description: NEW, running: true },
];
const summary = async (db: postgres.Sql, workspace: Workspace) => (await entries(db, workspace)).map(({ description, running }) => ({ description, running }));

/** Starts `OLD` on a fresh tracker and returns its id. */
async function startOld(page: Page, db: postgres.Sql, workspace: Workspace): Promise<string> {
  await page.goto("/tracker");
  await description(page).fill(OLD);
  await startButton(page).click();
  await confirmedRunning(page);
  const [row] = await entries(db, workspace);
  return row!.id;
}

const isStopOf = (r: Request, id: string) => r.method() === "POST" && r.postData() === JSON.stringify([id]);

/** Handles the first `times` stop requests for `id` with `handle`; everything else goes to the server. */
async function onStop(page: Page, id: string, handle: (route: Route) => unknown, times = 1) {
  let left = times;
  await page.route("**/tracker", (route) => (isStopOf(route.request(), id) && left-- > 0 ? handle(route) : route.continue()));
}

/** Records, on every DOM change of every page load, what the timer bar shows. */
async function recordFrames(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { timerFrames: seen });
    new MutationObserver(() => {
      const timer = document.querySelector('[data-testid="timer-bar"]');
      if (timer) seen.push(`${timer.getAttribute("data-state")}:${timer.querySelector("input")?.value ?? ""}`);
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
}

const frames = (page: Page) => page.evaluate(() => (window as unknown as { timerFrames: string[] }).timerFrames);

for (const arrives of ["never", "late"] as const) {
  test(`stop, reload, Start at once: a new timer runs, when the stop reaches the server ${arrives} (CLK-93)`, async ({ page, db, workspace }) => {
    await recordFrames(page);
    const id = await startOld(page, db, workspace);
    let held: Request | undefined;
    await onStop(page, id, (route) => void (held = route.request()));
    await stopButton(page).click();
    await expect.poll(() => held !== undefined).toBe(true);
    const headers = await held!.allHeaders();

    const response = await page.reload({ waitUntil: "commit" });
    await description(page).fill(NEW);
    await startButton(page).dblclick();
    if (arrives === "late") await page.request.post(held!.url(), { headers, data: held!.postData()! });

    await confirmedRunning(page);
    await expect(description(page)).toHaveValue(NEW);
    expect(await summary(db, workspace)).toEqual(oneRunningAfterTheOld);
    const served = await response!.text();
    expect(served).toContain('data-testid="timer-bar" data-state="idle"');
    expect(served).not.toContain("Your timer is running");
    expect((await frames(page)).filter((f) => f.startsWith("running:") && f !== `running:${NEW}`)).toEqual([]);
    await expect(page.getByTestId("timer-toast")).not.toContainText("already stopped");

    await page.reload();
    await confirmedRunning(page);
    await expect(description(page)).toHaveValue(NEW);
    expect(await summary(db, workspace)).toEqual(oneRunningAfterTheOld);
  });
}

test("what is typed before the page is ready stays in the field, and Start waits for it (CLK-93)", async ({ page, db, workspace }) => {
  await page.goto("/tracker");
  await expect(startButton(page)).toBeEnabled();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/_next/static/**/*.js", async (route) => {
    await gate;
    await route.continue();
  });
  await page.reload({ waitUntil: "commit" });
  await expect(startButton(page)).toBeDisabled();
  await description(page).fill(NEW);
  release();

  await expect(startButton(page)).toBeEnabled();
  await expect(description(page)).toHaveValue(NEW);
  await startButton(page).click();
  await confirmedRunning(page);
  expect(await summary(db, workspace)).toEqual([{ description: NEW, running: true }]);
});

test("the reloaded page can't get its stop through: Start still switches to a new timer (CLK-93)", async ({ page, db, workspace }) => {
  const id = await startOld(page, db, workspace);
  let sent = 0;
  // The first stop dies with the page; the reloaded page's stop fails as a network error.
  await onStop(page, id, (route) => (++sent === 1 ? undefined : route.abort()), 2);
  await stopButton(page).click();
  await expect.poll(() => sent).toBe(1);

  await page.reload({ waitUntil: "commit" });
  await description(page).fill(NEW);
  await startButton(page).click();

  await confirmedRunning(page);
  await expect(description(page)).toHaveValue(NEW);
  expect(await summary(db, workspace)).toEqual(oneRunningAfterTheOld);
});

test("a Stop that failed while the page stayed open is not sent again by a reload (CLK-93)", async ({ page, db, workspace }) => {
  const id = await startOld(page, db, workspace);
  await onStop(page, id, (route) => route.abort());
  await stopButton(page).click();
  await expect(page.getByTestId("timer-toast")).toContainText("Couldn't reach the server");
  await confirmedRunning(page);

  await page.reload();
  await confirmedRunning(page);
  await expect(description(page)).toHaveValue(OLD);
  expect(await summary(db, workspace)).toEqual([{ description: OLD, running: true }]);
});
