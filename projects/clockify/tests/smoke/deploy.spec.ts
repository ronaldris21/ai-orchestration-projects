import { expect, test } from "@playwright/test";

// Read-only checks that a freshly swapped environment serves the commit we just deployed. Never writes data:
// this suite runs against production.

test("health reports this environment, the deployed commit and a reachable database", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ status: "ok", db: "ok" });
  if (process.env.SMOKE_ENV) expect(body.env).toBe(process.env.SMOKE_ENV);
  if (process.env.SMOKE_VERSION) expect(body.version).toBe(process.env.SMOKE_VERSION);
});

test("the app shell renders the time tracker", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Time tracker" })).toBeVisible();
  await expect(page.getByTestId("topbar")).toContainText("Hourglass");
});
