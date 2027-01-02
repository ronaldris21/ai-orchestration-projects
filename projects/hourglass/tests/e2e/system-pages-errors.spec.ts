import type { Page } from "@playwright/test";
import postgres from "postgres";
import { expect, test } from "./fixtures/csp";
import { signInNewPerson } from "./helpers";
import { createMigratedThrowawayDb, type MigratedThrowawayDb } from "../../scripts/lib/db";
import { CI_E2E_SERVER } from "../../scripts/lib/e2e-server";
import { type RunningServer, startStandalone } from "../../scripts/lib/server";

// CLK-207: the in-app error page. It breaks its own database, so it starts its own server: CI only (release-gate.ts).

const fontSize = (page: Page, level: 1) => page.getByRole("heading", { level }).evaluate((el) => getComputedStyle(el).fontSize);

test.describe("errors", () => {
  test.describe.configure({ mode: "serial" });

  let db: MigratedThrowawayDb;
  let server: RunningServer;

  async function renameTable(from: string, to: string) {
    const sql = postgres(db.url, { max: 1, onnotice: () => {} });
    try {
      await sql.unsafe(`alter table "${from}" rename to "${to}"`);
    } finally {
      await sql.end();
    }
  }

  test.beforeAll(async () => {
    db = await createMigratedThrowawayDb("ci");
    server = await startStandalone({ databaseUrl: db.appUrl, ...CI_E2E_SERVER, quiet: true });
  });

  test.afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });

  test("a failing app page keeps the shell, shows the digest, and Try again spins and then recovers", async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ baseURL: server.url, colorScheme: "light" });
    const page = await context.newPage();
    const sql = postgres(db.url, { max: 1, onnotice: () => {} });
    await signInNewPerson(page, sql, { name: "Error Pages", workspace: "Error Pages WS" });
    await sql.end();

    await renameTable("time_entries", "time_entries_gone");
    await page.goto("/tracker");

    await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeVisible();
    expect(await fontSize(page, 1)).toBe("24px");
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(page.getByTestId("topbar")).toBeVisible();
    await expect(page.getByTestId("error-digest")).toHaveText(/^\d+$/);
    const [main, block] = await Promise.all([page.getByRole("main").boundingBox(), page.getByTestId("status-page").boundingBox()]);
    expect(block!.y - main!.y, "48px of space above the block").toBe(48);
    await expect(page.getByText("This page couldn't load. Try again, or pick another page from the menu.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to Time tracker" })).toHaveAttribute("href", "/tracker");
    await expect(page).toHaveTitle("Something went wrong · Hourglass");
    expect(await page.locator("body").innerText()).not.toMatch(/relation|time_entries|Failed query/i);

    // Other pages still work from the shell: the way out is the menu.
    await page.getByTestId("sidebar").getByRole("link", { name: "Calendar" }).click();
    await expect(page).toHaveURL(/\/calendar$/);
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeVisible();

    // Try again while the refetch is held: spinner and aria-busy, and still broken afterwards (no loop).
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === "/tracker",
      async (route) => {
        if (route.request().headers()["rsc"] !== "1") return route.continue();
        await gate;
        await route.continue().catch(() => {});
      },
    );
    const tryAgain = page.getByRole("button", { name: "Try again" });
    await tryAgain.click();
    await expect(tryAgain).toHaveAttribute("aria-busy", "true");
    await expect(tryAgain.locator("svg[data-slot='spinner']")).toBeVisible();
    release();
    await expect(tryAgain).not.toHaveAttribute("aria-busy", "true");
    await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeVisible();
    await page.unroute((url) => url.pathname === "/tracker");

    // Once the cause is gone, Try again brings the page back.
    await renameTable("time_entries_gone", "time_entries");
    await tryAgain.click();
    await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeHidden();
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(page).not.toHaveTitle(/Something went wrong/);
    await context.close();
  });
});
