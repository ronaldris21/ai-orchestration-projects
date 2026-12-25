import { expect, test } from "@playwright/test";

// Read-only checks that a freshly swapped environment serves the commit we just deployed. Signed out on purpose and
// never writes data (no sign-ups, no logins): this suite runs against production.

// The browser opens the health URL: it resolves *.localhost names (production's is hourglass.localhost, CLK-181), and Node's
// `request` fixture does not.
test("health reports this environment, the deployed commit and a reachable database", async ({ page }) => {
  const res = await page.goto("/api/health");
  expect(res?.status()).toBe(200);
  const body = JSON.parse(await res!.text());
  expect(body).toMatchObject({ status: "ok", db: "ok" });
  if (process.env.SMOKE_ENV) expect(body.env).toBe(process.env.SMOKE_ENV);
  if (process.env.SMOKE_VERSION) expect(body.version).toBe(process.env.SMOKE_VERSION);
});

test("signed out, / is the Hourglass landing page, with the ways in, and its static assets load", async ({ page }) => {
  // Static assets only: Next.js prefetches of linked pages (e.g. /signup?_rsc=…) may be aborted, and that is fine.
  const isAsset = (url: string) => new URL(url).pathname.startsWith("/_next/static/");
  const assets: { url: string; status: number }[] = [];
  const failed: string[] = [];
  page.on("response", (r) => {
    if (isAsset(r.url())) assets.push({ url: r.url(), status: r.status() });
  });
  page.on("requestfailed", (r) => {
    if (isAsset(r.url())) failed.push(`${r.url()} (${r.failure()?.errorText ?? "failed"})`);
  });

  await page.goto("/");
  await expect(page).toHaveURL(/:\d+\/$/);
  // One heading, without its words: a change to the headline is not a failed deploy.
  const headline = page.getByRole("heading", { level: 1 });
  await expect(headline).toHaveCount(1);
  await expect(headline).toBeVisible();
  const header = page.getByRole("banner");
  await expect(header.getByText("Hourglass", { exact: true })).toBeVisible();
  await expect(header.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
  await expect(header.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/signup");
  await page.waitForLoadState("networkidle");

  expect(failed).toEqual([]);
  expect(assets.filter((a) => a.status >= 400)).toEqual([]);
  expect(assets.some((a) => a.url.endsWith(".js"))).toBe(true);
  expect(assets.some((a) => a.url.endsWith(".css"))).toBe(true);
});

test("signed out, an app page asks for a login", async ({ page }) => {
  await page.goto("/tracker");
  await expect(page).toHaveURL(/\/login\?next=%2Ftracker$/);
  await expect(page.getByRole("heading", { level: 1, name: "Log in" })).toBeVisible();
});
