// CLK-93: a reload right after Stop can be rendered before the stop commits, or can cut the stop off before it is sent.
// Each test holds a request to force one of those orders, so nothing here depends on timing.
import type { Page, Request, Route } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { comeBack, dbClock, isStopOf, serverTimePasses, STOP_ROUTE, stopCookies, watchFor } from "./helpers";

const OLD = "Stopped before the reload";
const NEW = "Started right after it";

const bar = (page: Page) => page.getByTestId("timer-bar");
const description = (page: Page) => bar(page).getByPlaceholder("What are you working on?");
const startButton = (page: Page) => bar(page).getByRole("button", { name: "Start", exact: true }); // not "Edit start time"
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

/** The old entry ends where the new one starts or before it, and holds the minute it ran, counted once. */
async function expectOldTimeKept(db: postgres.Sql, workspace: Workspace) {
  const [row] = await db<{ seconds: number; apart: boolean }[]>`
    select o.duration_seconds as seconds, o.ended_at <= n.started_at as apart from time_entries o
    join time_entries n on n.workspace_id = o.workspace_id and n.ended_at is null
    where o.workspace_id = ${workspace.id} and o.ended_at is not null`;
  expect(row!.apart).toBe(true);
  expect(row!.seconds).toBeGreaterThanOrEqual(60);
  expect(row!.seconds).toBeLessThan(90);
}

/** Starts `OLD` on a fresh tracker, a minute ago so that stopping it saves it, and returns its id. */
async function startOld(page: Page, db: postgres.Sql, workspace: Workspace): Promise<string> {
  await page.goto("/tracker");
  await description(page).fill(OLD);
  await startButton(page).click();
  await confirmedRunning(page);
  const [row] = await db<{ id: string }[]>`
    update time_entries set started_at = started_at - interval '1 minute' where workspace_id = ${workspace.id} returning id`;
  return row!.id;
}

/** Handles the first `times` stop requests for `id` with `handle`; everything else goes to the server. */
async function onStop(page: Page, id: string, handle: (route: Route) => unknown, times = 1) {
  let left = times;
  await page.route(STOP_ROUTE, (route) => (isStopOf(route.request(), id) && left-- > 0 ? handle(route) : route.continue()));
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

/** Holds the scripts of every page loaded from now until the returned function is called: a slow load. */
async function holdScripts(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/_next/static/**/*.js", async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

const stillRunning = (page: Page) => page.getByTestId("timer-still-running");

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
    await expectOldTimeKept(db, workspace);
    const served = await response!.text();
    expect(served).toContain('data-testid="timer-bar" data-state="idle"');
    expect(served).not.toContain("Your timer is running");
    expect((await frames(page)).filter((f) => f.startsWith("running:") && f !== `running:${NEW}`)).toEqual([]);
    await expect(page.getByTestId("timer-toast").and(page.getByRole("alert"))).toHaveCount(0);

    await page.reload();
    await confirmedRunning(page);
    await expect(description(page)).toHaveValue(NEW);
    expect(await summary(db, workspace)).toEqual(oneRunningAfterTheOld);
    await expectOldTimeKept(db, workspace);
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

for (const lost of ["request", "answer"] as const) {
  test(`the reloaded page's stop loses its ${lost} after Start is pressed: a new timer still runs (CLK-93)`, async ({ page, db, workspace }) => {
    const id = await startOld(page, db, workspace);
    let sent = 0;
    let resent: Route | undefined;
    // The first stop dies with the page. The reloaded page's stop is held until Start is pressed, then fails as a network error.
    await onStop(page, id, (route) => void (++sent === 2 && (resent = route)), 2);
    await stopButton(page).click();
    await expect.poll(() => sent).toBe(1);

    await page.reload({ waitUntil: "commit" });
    await description(page).fill(NEW);
    await startButton(page).click();
    await expect.poll(() => sent).toBe(2);
    if (lost === "answer") await resent!.fetch();
    await resent!.abort();

    await confirmedRunning(page);
    await expect(description(page)).toHaveValue(NEW);
    expect(await summary(db, workspace)).toEqual(oneRunningAfterTheOld);
    await expectOldTimeKept(db, workspace);
  });
}

test("the reloaded page's stop fails with nothing pressed: the bar shows the old timer running again, and stays so (CLK-93)", async ({ page, db, workspace }) => {
  const id = await startOld(page, db, workspace);
  let sent = 0;
  await onStop(page, id, (route) => (++sent === 1 ? undefined : route.abort()), 2);
  await stopButton(page).click();
  await expect.poll(() => sent).toBe(1);

  for (let load = 0; load < 2; load++) {
    await page.reload();
    await confirmedRunning(page);
    await expect(description(page)).toHaveValue(OLD);
  }
  expect(sent).toBe(2);
  expect(await summary(db, workspace)).toEqual([{ description: OLD, running: true }]);
});

test("a Stop that failed while the page stayed open is not sent again by a reload (CLK-93)", async ({ page, db, workspace }) => {
  const id = await startOld(page, db, workspace);
  await onStop(page, id, (route) => route.abort());
  await stopButton(page).click();
  await expect(page.getByTestId("timer-toast")).toContainText("No answer from the server");
  await confirmedRunning(page);

  await page.reload();
  await confirmedRunning(page);
  await expect(description(page)).toHaveValue(OLD);
  expect(await summary(db, workspace)).toEqual([{ description: OLD, running: true }]);
});

for (const next of ["resent stop", "Start"] as const) {
  test(`a slow reload: the ${next} ends the entry when Stop was pressed, not when it arrives (CLK-93)`, async ({ page, db, workspace }) => {
    const id = await startOld(page, db, workspace);
    let sent = 0;
    // The first stop dies with the page; with a Start, the resent one never gets through either.
    await onStop(page, id, (route) => (++sent === 1 ? undefined : route.abort()), next === "Start" ? 2 : 1);
    const before = await dbClock(db);
    await stopButton(page).click();
    await expect.poll(() => sent).toBe(1);
    const after = await dbClock(db);

    const release = await holdScripts(page);
    await page.reload({ waitUntil: "commit" });
    await expect(startButton(page)).toBeDisabled();
    await serverTimePasses(db, after, 5_000);
    release();
    if (next === "Start") {
      await description(page).fill(NEW);
      await startButton(page).click();
      await confirmedRunning(page);
    } else await expect(page.getByTestId("timer-toast")).toContainText("Saved");

    const [old] = await db<{ ended: Date }[]>`select ended_at as ended from time_entries where id = ${id}`;
    expect(old!.ended.getTime()).toBeGreaterThan(before - 1_500);
    expect(old!.ended.getTime()).toBeLessThan(after + 1_500);
  });
}

test("the resent stop fails over typed text: it stays, the bar says the old timer runs, and nothing is saved onto it (CLK-93)", async ({ page, db, workspace }) => {
  const id = await startOld(page, db, workspace);
  let sent = 0;
  let resent: Route | undefined;
  await onStop(page, id, (route) => void (++sent === 2 && (resent = route)), 2);
  await stopButton(page).click();
  await expect.poll(() => sent).toBe(1);

  await page.reload({ waitUntil: "commit" });
  await description(page).fill("Started right");
  await bar(page).getByRole("button", { name: "Billable" }).click();
  await expect.poll(() => sent).toBe(2);
  await resent!.abort();

  await expect(stillRunning(page)).toContainText("may still be running");
  await description(page).fill(NEW);
  await comeBack(page);
  await description(page).blur();
  await expect(description(page)).toHaveValue(NEW);
  await expect(bar(page).getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "true");
  expect(await summary(db, workspace)).toEqual([{ description: OLD, running: true }]);

  await startButton(page).click();
  await confirmedRunning(page);
  await expect(stillRunning(page)).toHaveCount(0);
  expect(await summary(db, workspace)).toEqual(oneRunningAfterTheOld);
  await expectOldTimeKept(db, workspace);
});

test("an offline Stop: what is typed stays once the server is reached again, and the old timer is named as running (CLK-93)", async ({ page, db, workspace }) => {
  const id = await startOld(page, db, workspace);
  await page.route("**/tracker", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  let lost: Route | undefined;
  await onStop(page, id, (route) => void (lost = route));
  await stopButton(page).click();
  await expect.poll(() => lost !== undefined).toBe(true);
  await description(page).fill(NEW);
  await lost!.abort();
  await expect(page.getByTestId("timer-toast")).toContainText("No answer from the server");
  await page.unroute("**/tracker");
  await comeBack(page);

  await expect(stillRunning(page)).toContainText("may still be running");
  await expect(description(page)).toHaveValue(NEW);
  await startButton(page).click();
  await confirmedRunning(page);
  expect(await summary(db, workspace)).toEqual(oneRunningAfterTheOld);
  await expectOldTimeKept(db, workspace);
});

test("Start right after a reload: the resent stop, refused because the new timer already runs, says nothing (CLK-354)", async ({ page, db, workspace }) => {
  const id = await startOld(page, db, workspace);
  let sent = 0;
  let resent: Route | undefined;
  await onStop(page, id, (route) => void (++sent === 2 && (resent = route)), 2);
  await stopButton(page).click();
  await expect.poll(() => sent).toBe(1);
  await page.reload({ waitUntil: "commit" });
  await expect.poll(() => sent).toBe(2);

  // The server has the Start, and the page has not heard yet, when the resent stop is refused.
  let start: Route | undefined;
  await page.route("**/tracker", (route) => (!start && (route.request().postData() ?? "").includes(NEW) ? void (start = route) : route.fallback()));
  await description(page).fill(NEW);
  await startButton(page).click();
  await expect.poll(() => start !== undefined).toBe(true);
  const started = await start!.fetch();
  const refused = await resent!.fetch();
  expect(await refused.json()).toMatchObject({ ok: false, code: "conflict" });
  const saidFailed = await watchFor(page, '[data-testid="timer-toast"][role="alert"]');
  await resent!.fulfill({ response: refused });
  // The page gives a failed stop a second, for the case that it is being unloaded, before it would say anything.
  await expect.poll(() => stopCookies(page)).toEqual([]);
  await start!.fulfill({ response: started });

  await confirmedRunning(page);
  await expect(description(page)).toHaveValue(NEW);
  expect(await saidFailed()).toBe(false);
  expect(await summary(db, workspace)).toEqual(oneRunningAfterTheOld);
});

const billableButton = (page: Page) => bar(page).getByRole("button", { name: "Billable" });
const billableOf = async (db: postgres.Sql, workspace: Workspace) =>
  (await db<{ billable: boolean }[]>`select billable from time_entries where workspace_id = ${workspace.id}`).map((e) => e.billable);

for (const [presses, pressed] of [[1, true], [2, false]] as const) {
  test(`Billable pressed ${presses === 1 ? "once" : "twice"} before the page is ready ends ${pressed ? "pressed" : "not pressed"} (CLK-375)`, async ({ page, db, workspace }) => {
    await page.goto("/tracker");
    await expect(startButton(page)).toBeEnabled();
    const release = await holdScripts(page);
    await page.reload({ waitUntil: "commit" });
    await expect(startButton(page)).toBeDisabled();
    await description(page).fill(NEW);
    for (let i = 0; i < presses; i++) await billableButton(page).click();
    // Nothing shows as pressed until the page holds the press, so nothing can jump back.
    await expect(billableButton(page)).toHaveAttribute("aria-pressed", "false");
    release();

    await expect(startButton(page)).toBeEnabled();
    await expect(billableButton(page)).toHaveAttribute("aria-pressed", String(pressed));
    await expect(description(page)).toHaveValue(NEW);
    await startButton(page).click();
    await confirmedRunning(page);
    await expect(billableButton(page)).toHaveAttribute("aria-pressed", String(pressed));
    expect(await billableOf(db, workspace)).toEqual([pressed]);
  });
}

test("Billable pressed on a running timer before the page is ready shows pressed while the write is out, and is saved (CLK-375)", async ({ page, db, workspace }) => {
  await startOld(page, db, workspace);
  const release = await holdScripts(page);
  await page.reload({ waitUntil: "commit" });
  await expect(stopButton(page)).toBeDisabled();
  let write: Route | undefined;
  await page.route("**/tracker", (route) => (!write && (route.request().postData() ?? "").includes('"billable"') ? void (write = route) : route.fallback()));
  await billableButton(page).click();
  release();

  await expect.poll(() => write !== undefined).toBe(true);
  await expect(billableButton(page)).toHaveAttribute("aria-pressed", "true");
  await write!.continue();
  await expect.poll(() => billableOf(db, workspace)).toEqual([true]);
});
