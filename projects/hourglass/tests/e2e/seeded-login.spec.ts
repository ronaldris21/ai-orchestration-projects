import { execFileSync } from "node:child_process";
import { addDays, localDate } from "../../src/lib/time";
import { expect, test } from "./fixtures/csp";
import { logIn, PASSWORD } from "./helpers";

const SEEDED_EMAIL = "demo@hourglass.test";
const NO_LOGIN_EMAIL = "priya@demo.hourglass.test";

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  for (const fixture of ["seed-demo", "seed-customers"]) {
    execFileSync("pnpm", ["exec", "tsx", `tests/e2e/fixtures/${fixture}.ts`], {
      env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL, SEED_PASSWORD: PASSWORD },
      stdio: "inherit",
    });
  }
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

test("the freelancer persona logs in and sees recent entries with a project and a total", async ({ page }) => {
  await page.goto("/login");
  await logIn(page, "dev@nomad.test");
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.getByTestId("workspace-name")).toHaveText("Nomad Dev");
  const day = page.getByTestId("entry-day").first();
  await expect(day.getByTestId("entry-row").first()).toBeVisible();
  await expect(day.getByTestId("day-total")).not.toHaveText("0:00:00");
});

test("the admin persona's Team page lists the 4 Kestrel members", async ({ page }) => {
  await page.goto("/login");
  await logIn(page, "admin@kestrel.test");
  await expect(page).toHaveURL(/\/tracker$/);
  await page.goto("/team");
  await expect(page.getByTestId("workspace-name")).toHaveText("Kestrel Accounting");
  await expect(page.getByTestId("member-row")).toHaveCount(4);
});

test("the admin's summary by project tells the Bookkeeping rows apart by client, with totals unchanged", async ({ page }) => {
  await page.goto("/login");
  await logIn(page, "admin@kestrel.test");
  await expect(page).toHaveURL(/\/tracker$/);
  const today = localDate(new Date(), "America/New_York");
  const range = `from=${addDays(today, -44)}&to=${today}`;

  await page.goto(`/reports/summary?${range}&group=client`);
  const total = await page.getByTestId("summary-total").innerText();
  expect(total).not.toBe("0:00:00");

  await page.goto(`/reports/summary?${range}&group=project`);
  await expect(page.getByTestId("summary-total")).toHaveText(total);
  const bookkeeping = page.getByTestId("summary-group-row").filter({ hasText: /^Bookkeeping/ });
  await expect(bookkeeping).toHaveCount(10);
  const clients = await bookkeeping.getByTestId("summary-client").allInnerTexts();
  expect(new Set(clients).size).toBe(10);
  expect(clients).toContain("Alder Dental");
  expect(clients).toContain("Juniper Cafe");
  await expect(page.getByRole("row", { name: /Bookkeeping.*Alder Dental/ })).toHaveCount(1);
});
