import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { formatDuration } from "../../src/lib/time";
import { expect, test } from "./fixtures/account";
import { serverElapsedSeconds } from "./fixtures/running-timer";

// Signed in as the worker's shared account (fixtures/account.ts), in a fresh workspace with no running timer.

const bar = (page: Page) => page.getByTestId("timer-bar");
const description = (page: Page) => bar(page).getByPlaceholder("What are you working on?");
const startButton = (page: Page) => bar(page).getByRole("button", { name: "Start", exact: true }); // not "Edit start time"
const stopButton = (page: Page) => bar(page).getByRole("button", { name: "Stop" });
const elapsed = (page: Page) => bar(page).getByTestId("timer-elapsed");

async function confirmedRunning(page: Page) {
  await expect(stopButton(page)).toBeVisible();
  await expect(bar(page)).toHaveAttribute("aria-busy", "false");
}

async function elapsedSeconds(page: Page): Promise<number> {
  const text = (await elapsed(page).textContent()) ?? "";
  const [h, m, s] = text.trim().split(":").map(Number);
  return (h ?? 0) * 3600 + (m ?? 0) * 60 + (s ?? 0);
}

// Elapsed is judged against the server's started_at, never against a sleep: under load a sleep drifts from the moment
// the server stamped the start. The bar's offset to the server clock is estimated from one page load, so allow a second.
const SERVER_CLOCK_SLACK_SECONDS = 1;

async function expectElapsedFromServerStart(page: Page, db: postgres.Sql, userId: string) {
  const earliest = await serverElapsedSeconds(db, userId);
  const shown = await elapsedSeconds(page);
  const latest = await serverElapsedSeconds(db, userId);
  expect(shown).toBeGreaterThanOrEqual(Math.floor(earliest) - SERVER_CLOCK_SLACK_SECONDS);
  expect(shown).toBeLessThanOrEqual(Math.ceil(latest) + SERVER_CLOCK_SLACK_SECONDS);
}

function timeUntilState(page: Page, state: "running" | "idle"): Promise<number> {
  return page.evaluate(
    (want) =>
      new Promise<number>((resolve) => {
        const el = document.querySelector('[data-testid="timer-bar"]')!;
        let clickedAt = 0;
        el.addEventListener("click", () => (clickedAt = performance.now()), { capture: true, once: true });
        new MutationObserver((_, obs) => {
          if (clickedAt && el.getAttribute("data-state") === want) {
            obs.disconnect();
            resolve(performance.now() - clickedAt);
          }
        }).observe(el, { attributes: true, attributeFilter: ["data-state"] });
      }),
    state,
  );
}

test.beforeEach(async ({ page }) => {
  await page.goto("/tracker");
  await expect(bar(page)).toHaveAttribute("aria-busy", "false");
  if (await stopButton(page).isVisible()) {
    await stopButton(page).click();
    await expect(startButton(page)).toBeEnabled();
  }
  await page.reload();
  await expect(startButton(page)).toBeEnabled();
});

test("the idle bar: placeholder, billable toggle, 0:00:00 and Start", async ({ page }) => {
  await expect(description(page)).toHaveValue("");
  await expect(bar(page).getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "false");
  await expect(elapsed(page)).toHaveText("0:00:00");
  await expect(startButton(page)).toBeVisible();
});

test("start, reload: still running from the server's start time; stop saves and clears the bar", async ({ page, db, workspace }) => {
  await description(page).fill("Writing the proposal");
  await bar(page).getByRole("button", { name: "Billable" }).click();
  const shown = timeUntilState(page, "running");
  await startButton(page).click();
  expect(await shown).toBeLessThan(300);
  await expect(stopButton(page)).toBeVisible();
  await expect(page).toHaveTitle(/^▶ 0:00:0\d · Writing the proposal$/);

  await expect(bar(page)).toHaveAttribute("aria-busy", "false");
  await db`update time_entries set started_at = started_at - interval '3 seconds' where user_id = ${workspace.userId} and ended_at is null`;
  await page.reload();
  await expect(stopButton(page)).toBeVisible();
  await expect(description(page)).toHaveValue("Writing the proposal");
  await expect(bar(page).getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "true");
  await expectElapsedFromServerStart(page, db, workspace.userId);
  const before = await elapsedSeconds(page);
  await expect.poll(() => elapsedSeconds(page), { timeout: 3_000 }).toBeGreaterThan(before);

  await stopButton(page).click();
  await expect(startButton(page)).toBeVisible();
  await expect(description(page)).toHaveValue("");
  await expect(elapsed(page)).toHaveText("0:00:00");
  const savedSeconds = async () => {
    const [row] = await db<{ duration_seconds: number }[]>`
      select duration_seconds from time_entries where workspace_id = ${workspace.id} and ended_at is not null`;
    return row?.duration_seconds ?? 0;
  };
  await expect.poll(savedSeconds).toBeGreaterThanOrEqual(3);
  await expect(page.getByTestId("timer-toast")).toHaveText(`Saved ${formatDuration(await savedSeconds())}.`);
  await expect(page).toHaveTitle("Time tracker · Hourglass");

  await page.reload();
  await expect(startButton(page)).toBeVisible();
});

test("Enter in the description starts the timer", async ({ page }) => {
  await description(page).fill("Client call");
  await description(page).press("Enter");
  await confirmedRunning(page);
  await page.reload();
  await expect(description(page)).toHaveValue("Client call");
});

test("two tabs: each follows the other on focus", async ({ page, context }) => {
  const other = await context.newPage();
  await other.goto("/tracker");
  await expect(startButton(other)).toBeVisible();

  await description(page).fill("Shared timer");
  await startButton(page).click();
  await confirmedRunning(page);

  await other.bringToFront();
  await other.evaluate(() => window.dispatchEvent(new Event("focus"))); // not left to the browser: the next poll is 30 s away
  await expect(stopButton(other)).toBeVisible({ timeout: 10_000 });
  await expect(description(other)).toHaveValue("Shared timer");

  await stopButton(other).click();
  await expect(startButton(other)).toBeVisible();
  await expect(bar(other)).toHaveAttribute("aria-busy", "false"); // the server has answered the Stop: one read is all this tab gets
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(startButton(page)).toBeVisible({ timeout: 10_000 });
  await expect(page).toHaveTitle("Time tracker · Hourglass");
});

// Back shows the page the router kept, as the server first rendered it: here without a timer. The next poll is 30 s away.
test("back on the tracker with Back, the bar reads the timer at once", async ({ page, db, workspace }) => {
  await description(page).fill("First text");
  await startButton(page).click();
  await confirmedRunning(page);
  await page.getByTestId("sidebar").getByRole("link", { name: "Tags" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Tags" })).toBeVisible();
  await db`update time_entries set description = 'Second text, saved', started_at = started_at - interval '1 hour' where workspace_id = ${workspace.id} and ended_at is null`;

  await page.goBack();
  await expect(description(page)).toHaveValue("Second text, saved");
  await expect(stopButton(page)).toBeVisible();
  await expectElapsedFromServerStart(page, db, workspace.userId);
});

test("editing the description while running saves it, debounced and on blur", async ({ page, db, workspace }) => {
  const savedDescription = async () => {
    const [row] = await db<{ description: string }[]>`select description from time_entries where user_id = ${workspace.userId} and ended_at is null`;
    return row?.description;
  };
  await description(page).fill("Draft");
  await description(page).press("Enter");
  await confirmedRunning(page);

  await description(page).fill("Draft, typed then paused");
  await expect(page).toHaveTitle(/· Draft, typed then paused$/);
  await expect.poll(savedDescription).toBe("Draft, typed then paused");
  await page.reload();
  await expect(description(page)).toHaveValue("Draft, typed then paused");

  // The page's timers are stopped, so the debounce can't fire: only the blur can save this.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  await description(page).fill("Then blurred");
  await page.getByRole("heading", { name: "Time tracker" }).click();
  await expect.poll(savedDescription).toBe("Then blurred");
  await page.clock.resume();
  await page.reload();
  await expect(description(page)).toHaveValue("Then blurred");
});

test("the start-time editor moves the start back and rejects a future start", async ({ page }) => {
  await startButton(page).click();
  await confirmedRunning(page);

  await elapsed(page).click();
  const input = page.getByLabel("Start time", { exact: true });
  const value = await input.inputValue();
  const shift = (seconds: number) => new Date(Date.parse(`${value}Z`) + seconds * 1000).toISOString().slice(0, 19);

  await input.fill(shift(3_600));
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("form", { name: "Edit start time" }).getByRole("alert")).toHaveText("The start time can't be in the future.");

  await input.fill(shift(-3_600));
  await page.getByRole("button", { name: "Save" }).click();
  await expect(input).toBeHidden();
  expect(await elapsedSeconds(page)).toBeGreaterThanOrEqual(3_600);
  await page.reload();
  expect(await elapsedSeconds(page)).toBeGreaterThanOrEqual(3_600);
  await expect(page).toHaveTitle(/^▶ 1:00:\d\d · \(no description\)$/);
});

// Every instant is an offset from the moment the test runs, so it never depends on the time of day and nothing lies after now.
test("moving the running start back over finished entries asks first, and the start stays until Save anyway", async ({ page, db, workspace }) => {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  const finished = (description: string, from: number, to: number) => ({
    workspace_id: workspace.id,
    user_id: workspace.userId,
    description,
    started_at: ago(from),
    ended_at: ago(to),
    duration_seconds: (from - to) * 60,
  });
  await db`insert into time_entries ${db([finished("Standup", 240, 210), finished("Review", 195, 180)])}`;
  await db`insert into time_entries (workspace_id, user_id, description, started_at) values (${workspace.id}, ${workspace.userId}, 'Running work', ${ago(60)})`;
  const storedStart = async () => {
    const [row] = await db<{ started_at: Date }[]>`select started_at from time_entries where user_id = ${workspace.userId} and ended_at is null`;
    return row!.started_at.getTime();
  };
  const originalStart = await storedStart();

  await page.goto("/tracker");
  await confirmedRunning(page);
  await elapsed(page).click();
  const editor = page.getByRole("form", { name: "Edit start time" });
  const input = editor.getByLabel("Start time", { exact: true });
  const value = await input.inputValue();
  await input.fill(new Date(Date.parse(`${value}Z`) - 170 * 60_000).toISOString().slice(0, 19));
  await input.press("Enter");

  const confirm = page.getByTestId("entry-confirm");
  await expect(confirm).toContainText("Overlaps 2 entries");
  await expect(confirm.getByTestId("entry-confirm-overlap")).toHaveCount(2);
  await expect(confirm.getByTestId("entry-confirm-overlap").first()).toContainText("Standup");
  await expect(confirm.getByTestId("entry-confirm-overlap").last()).toContainText("Review");
  await expect(confirm.getByRole("button", { name: "Back to the times" })).toBeFocused();
  expect(await storedStart()).toBe(originalStart);
  expect(await elapsedSeconds(page)).toBeLessThan(2 * 3_600);

  await confirm.getByRole("button", { name: "Back to the times" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(input).toBeFocused();
  expect(await storedStart()).toBe(originalStart);

  await input.press("Enter");
  await confirm.getByRole("button", { name: "Save anyway" }).click();
  await expect(editor).toBeHidden();
  expect(await elapsedSeconds(page)).toBeGreaterThanOrEqual(3 * 3_600);
  expect(await storedStart()).toBeLessThan(originalStart - 169 * 60_000);
  await expect(stopButton(page)).toBeVisible();
});

test("a start the server rejects rolls the bar back and shows a toast", async ({ page }) => {
  await description(page).fill("x".repeat(3001));
  await description(page).press("Enter");
  await expect(page.getByTestId("timer-toast")).toHaveText("Description can be at most 3000 characters.");
  await expect(startButton(page)).toBeVisible();
  await expect(bar(page)).toHaveAttribute("data-state", "idle");
  await expect(description(page)).toHaveValue("x".repeat(3001));
  await page.reload();
  await expect(startButton(page)).toBeVisible();
});

test("double clicks: Start tracks one timer, and Stop stops it without starting another", async ({ page, db, workspace }) => {
  await description(page).fill("Double clicked");
  await startButton(page).dblclick();
  await confirmedRunning(page);
  await expect.poll(() => serverElapsedSeconds(db, workspace.userId)).toBeGreaterThanOrEqual(2);
  await page.reload();
  await expect(stopButton(page)).toBeVisible();
  await expect(description(page)).toHaveValue("Double clicked");
  expect(await elapsedSeconds(page)).toBeGreaterThanOrEqual(1);

  await stopButton(page).dblclick();
  await expect(bar(page)).toHaveAttribute("aria-busy", "false");
  await expect(startButton(page)).toBeVisible();
  await expect(page.getByTestId("timer-toast")).toHaveText(/^Saved 0:00:0\d\.$/);
  await page.reload();
  await expect(startButton(page)).toBeVisible();
  await expect(description(page)).toHaveValue("");
});

test("a stale tab's Stop doesn't stop the newer timer another tab started", async ({ page, context, db, workspace }) => {
  await description(page).fill("First");
  await startButton(page).click();
  await confirmedRunning(page);

  const stale = await context.newPage();
  await stale.clock.install();
  await stale.goto("/tracker");
  await expect(description(stale)).toHaveValue("First");
  await stale.clock.pauseAt(Date.now() + 60_000); // no polling while the other tab moves on: this tab keeps showing "First"

  await expect.poll(() => serverElapsedSeconds(db, workspace.userId)).toBeGreaterThanOrEqual(1);
  await stopButton(page).click();
  await expect(startButton(page)).toBeEnabled();
  await description(page).fill("Second");
  await startButton(page).click();
  await confirmedRunning(page);

  // A frozen clock also stalls React's streamed Suspense reveal and transitions (setTimeout, rAF), so the tab runs again
  // for the click. The next poll is 30 s of its own time away.
  await stale.clock.resume();
  await stopButton(stale).click();
  await expect(stale.getByTestId("timer-toast")).toHaveText("A different timer is running now.");
  await expect(description(stale)).toHaveValue("Second");
  await expect(stopButton(stale)).toBeVisible();

  await page.reload();
  await expect(stopButton(page)).toBeVisible();
  await expect(description(page)).toHaveValue("Second");
});

test("stop then an immediate reload: the bar is idle and the entry is listed (CLK-46)", async ({ page, db, workspace }) => {
  const label = `stop-reload ${Date.now()}`;
  await description(page).fill(label);
  await startButton(page).click();
  await confirmedRunning(page);
  await expect.poll(() => serverElapsedSeconds(db, workspace.userId)).toBeGreaterThanOrEqual(1);
  await stopButton(page).click();
  await page.reload();
  await expect(startButton(page)).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText(label).first()).toBeVisible({ timeout: 8_000 });
  await expect(bar(page)).toHaveAttribute("data-state", "idle");
});

test("stop response delayed 1 s, reload mid-flight: the bar and list match the server (CLK-46)", async ({ page, db, workspace }) => {
  const label = `stop-slow ${Date.now()}`;
  await description(page).fill(label);
  await startButton(page).click();
  await confirmedRunning(page);
  await expect.poll(() => serverElapsedSeconds(db, workspace.userId)).toBeGreaterThanOrEqual(1);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/{tracker,tracker/stop}", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    setTimeout(release, 1_000);
    await gate;
    await route.continue().catch(() => {});
  });
  await stopButton(page).click();
  await page.reload();
  await page.unroute("**/{tracker,tracker/stop}");
  // The request may die with the old page, so the server may still be running the timer. Either way bar and list agree.
  // eslint-disable-next-line no-restricted-properties -- the dropped request leaves nothing to wait for: the server may or may not stop
  await page.waitForTimeout(3_000);
  const idle = (await bar(page).getAttribute("data-state")) === "idle";
  expect(await page.getByText(label).count() > 0).toBe(idle);
});

test("Start and Stop show a spinner and aria-busy while the action is in flight (CLK-116)", async ({ page }) => {
  const spinner = (button: ReturnType<typeof startButton>) => button.locator("[data-slot='spinner']");
  let release!: () => void;
  let gate = new Promise<void>((resolve) => (release = resolve));
  const reopen = () => (gate = new Promise<void>((resolve) => (release = resolve)));
  await page.route("**/{tracker,tracker/stop}", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await gate;
    await route.continue().catch(() => {});
  });

  await description(page).fill("Pending spinner");
  await startButton(page).click();
  await expect(stopButton(page)).toHaveAttribute("aria-busy", "true");
  await expect(spinner(stopButton(page))).toBeVisible();
  await expect(stopButton(page)).toBeDisabled();
  release();
  await confirmedRunning(page);
  await expect(stopButton(page)).not.toHaveAttribute("aria-busy", "true");
  await expect(spinner(stopButton(page))).toHaveCount(0);

  reopen();
  await stopButton(page).click();
  await expect(startButton(page)).toHaveAttribute("aria-busy", "true");
  await expect(spinner(startButton(page))).toBeVisible();
  await startButton(page).click({ force: true });
  await startButton(page).click({ force: true });
  release();
  await expect(startButton(page)).not.toHaveAttribute("aria-busy", "true");
  await expect(startButton(page)).toBeEnabled();
  await expect(bar(page)).toHaveAttribute("data-state", "idle");
});
