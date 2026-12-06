import { expect, type Page, test } from "@playwright/test";
import { signUp } from "./helpers";

// CLK-7: the timer bar on /tracker. The server owns the running timer; these flows check that the bar never disagrees
// with it across reloads and tabs.

const bar = (page: Page) => page.getByTestId("timer-bar");
const description = (page: Page) => bar(page).getByPlaceholder("What are you working on?");
const startButton = (page: Page) => bar(page).getByRole("button", { name: "Start" });
const stopButton = (page: Page) => bar(page).getByRole("button", { name: "Stop" });
const elapsed = (page: Page) => bar(page).getByTestId("timer-elapsed");

/** Waits until the server has confirmed an optimistic start (the bar is busy only in that window). */
async function confirmedRunning(page: Page) {
  await expect(stopButton(page)).toBeVisible();
  await expect(bar(page)).toHaveAttribute("aria-busy", "false");
}

/** Elapsed seconds shown in the bar ("1:02:03" → 3723). */
async function elapsedSeconds(page: Page): Promise<number> {
  const text = (await elapsed(page).textContent()) ?? "";
  const [h, m, s] = text.trim().split(":").map(Number);
  return (h ?? 0) * 3600 + (m ?? 0) * 60 + (s ?? 0);
}

/** Milliseconds from the next click on the bar's button until the bar shows `state`, measured inside the page. */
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
  await signUp(page);
});

test("the idle bar: placeholder, billable toggle, 0:00:00 and Start", async ({ page }) => {
  await expect(description(page)).toHaveValue("");
  await expect(bar(page).getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "false");
  await expect(elapsed(page)).toHaveText("0:00:00");
  await expect(startButton(page)).toBeVisible();
});

test("start, reload: still running from the server's start time; stop saves and clears the bar", async ({ page }) => {
  await description(page).fill("Writing the proposal");
  await bar(page).getByRole("button", { name: "Billable" }).click();
  const shown = timeUntilState(page, "running");
  await startButton(page).click();
  expect(await shown).toBeLessThan(300);
  await expect(stopButton(page)).toBeVisible();
  await expect(page).toHaveTitle(/^▶ 0:00:0\d · Writing the proposal$/);

  await page.waitForTimeout(3_000);
  await page.reload();
  await expect(stopButton(page)).toBeVisible();
  await expect(description(page)).toHaveValue("Writing the proposal");
  await expect(bar(page).getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "true");
  expect(await elapsedSeconds(page)).toBeGreaterThanOrEqual(3);
  // It ticks every second.
  const before = await elapsedSeconds(page);
  await expect.poll(() => elapsedSeconds(page), { timeout: 3_000 }).toBeGreaterThan(before);

  await stopButton(page).click();
  await expect(startButton(page)).toBeVisible();
  await expect(description(page)).toHaveValue("");
  await expect(elapsed(page)).toHaveText("0:00:00");
  await expect(page.getByTestId("timer-toast")).toHaveText(/^Saved 0:00:0[3-9]\.$/);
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
  await expect(stopButton(other)).toBeVisible({ timeout: 10_000 });
  await expect(description(other)).toHaveValue("Shared timer");

  await stopButton(other).click();
  await expect(startButton(other)).toBeVisible();
  await page.bringToFront();
  await expect(startButton(page)).toBeVisible({ timeout: 10_000 });
  await expect(page).toHaveTitle("Time tracker · Hourglass");
});

test("editing the description while running saves it, debounced and on blur", async ({ page }) => {
  await description(page).fill("Draft");
  await description(page).press("Enter");
  await confirmedRunning(page);

  await description(page).fill("Draft, typed then paused");
  await expect(page).toHaveTitle(/· Draft, typed then paused$/);
  await page.waitForTimeout(2_000); // past the debounce, no blur
  await page.reload();
  await expect(description(page)).toHaveValue("Draft, typed then paused");

  await description(page).fill("Then blurred");
  await page.getByRole("heading", { name: "Time tracker" }).click();
  await page.waitForTimeout(500);
  await page.reload();
  await expect(description(page)).toHaveValue("Then blurred");
});

test("the start-time editor moves the start back and rejects a future start", async ({ page }) => {
  await startButton(page).click();
  await confirmedRunning(page);

  await elapsed(page).click();
  const input = page.getByLabel("Start time", { exact: true });
  const value = await input.inputValue(); // yyyy-MM-ddTHH:mm:ss in the user's zone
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

test("a start the server rejects rolls the bar back and shows a toast", async ({ page }) => {
  await description(page).fill("x".repeat(3001));
  await description(page).press("Enter");
  await expect(page.getByTestId("timer-toast")).toHaveText("Description can be at most 3000 characters.");
  await expect(startButton(page)).toBeVisible();
  await expect(bar(page)).toHaveAttribute("data-state", "idle");
  await expect(description(page)).toHaveValue("x".repeat(3001)); // the draft is kept so it can be fixed
  await page.reload();
  await expect(startButton(page)).toBeVisible();
});
