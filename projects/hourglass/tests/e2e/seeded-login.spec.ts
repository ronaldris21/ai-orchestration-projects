import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { logIn, PASSWORD } from "./helpers";

const SEEDED_EMAIL = "demo@hourglass.test";
const NO_LOGIN_EMAIL = "priya@demo.hourglass.test";

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  execFileSync("pnpm", ["exec", "tsx", "--conditions=react-server", "tests/e2e/fixtures/seed-demo.ts"], {
    env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL, SEED_PASSWORD: PASSWORD },
    stdio: "inherit",
  });
});

test("a seeded user logs in through the real login form and sees entries under Yesterday", async ({ page }) => {
  await page.goto("/login");
  await logIn(page, SEEDED_EMAIL);
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.getByRole("heading", { level: 3, name: "Yesterday" })).toBeVisible();
  const yesterday = page.getByTestId("entry-day").filter({ has: page.getByRole("heading", { level: 3, name: "Yesterday" }) });
  await expect(yesterday.getByTestId("entry-row").first()).toBeVisible();
  await expect(yesterday.getByTestId("day-total")).not.toHaveText("0:00:00");
});

test("a seeded user without a login cannot sign in with any password", async ({ page }) => {
  await page.goto("/login");
  await logIn(page, NO_LOGIN_EMAIL);
  await expect(page).toHaveURL(/\/login$/);
});
