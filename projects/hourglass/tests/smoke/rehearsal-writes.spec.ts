import { expect, test } from "@playwright/test";

// CLK-52: the deploy rehearsal starts the app production runs now against the migrated copy of production, and runs
// this commit's smoke there. This file writes (sign-up, a timer entry), so it runs only on that throwaway copy:
// the pipeline sets SMOKE_ALLOW_WRITES=1 for the rehearsal alone, and the env and port must both say rehearsal.
const port = Number(new URL(process.env.SMOKE_BASE_URL ?? "http://x").port);
const onCopy =
  process.env.SMOKE_ALLOW_WRITES === "1" && process.env.SMOKE_ENV === "rehearsal" && port >= 3300 && port <= 3399;
test.skip(!onCopy, "writes only on the rehearsal copy (SMOKE_ALLOW_WRITES=1, SMOKE_ENV=rehearsal, a 33xx port)");

test("the running app still signs up, tracks time and reads it back on the migrated schema", async ({ page }) => {
  const email = `rehearsal-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@example.test`;
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Rehearsal");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(`rehearsal-${Math.random().toString(36).slice(2)}`);
  await page.getByLabel("Workspace name").fill("Rehearsal");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/tracker$/);

  const bar = page.getByTestId("timer-bar");
  await bar.getByPlaceholder("What are you working on?").fill("Rehearsal entry");
  await bar.getByRole("button", { name: "Start" }).click();
  await expect(bar).toHaveAttribute("data-state", "running");
  await expect(bar).toHaveAttribute("aria-busy", "false"); // the server answered: the start is saved, or refused
  await page.reload();
  await expect(bar.getByRole("button", { name: "Stop" })).toBeVisible();
  // A timer stopped under a second is discarded. The bar's clock is good to a second, so wait until it shows 2.
  await expect(bar.getByTestId("timer-elapsed")).not.toHaveText(/^0:00:0[01]$/);
  await bar.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByTestId("timer-toast")).toHaveText(/^Saved /);
  await page.reload();
  await expect(page.getByText("Rehearsal entry").first()).toBeVisible();

  for (const path of ["/reports", "/projects", "/clients", "/tags"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBeLessThan(400);
  }
});
