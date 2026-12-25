import { type Page } from "@playwright/test";
import { expect, test } from "./fixtures/account";

// Regression row A4: on a phone nothing scrolls sideways. Tables may scroll inside their own box, but neither the
// document nor <main> may be wider than the viewport. <main> scrolls on its own, so the document alone cannot see what
// sticks out inside it. Each page is filled with long names so the widest layout is exercised.
const PAGES = ["/tracker", "/clients", "/projects", "/tags", "/team", "/timesheet", "/settings"] as const;
// Stands in for a phone whose fallback font is wider than this machine's (CLK-326).
const WIDE_FONT = 'Verdana, "DejaVu Sans", sans-serif';

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const boxes = await page.evaluate(() =>
    [document.documentElement, document.querySelector("main")!].map((el) => ({ box: el.tagName.toLowerCase(), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth })),
  );
  for (const { box, scrollWidth, clientWidth } of boxes) {
    expect.soft(scrollWidth, `${label}: <${box}> scrolls to ${scrollWidth}px in ${clientWidth}px`).toBeLessThanOrEqual(clientWidth);
  }
}

for (const width of [320, 375]) {
  test.describe(`${width}px wide`, () => {
    test.use({ viewport: { width, height: 812 } });

    test(`A4: owner pages don't scroll sideways at ${width}px`, async ({ page, db, workspace, addMember }) => {
      const long = "Extraordinarily Long Name For Layout Testing";
      await addMember("Maximilian Alexander Montgomery-Whitfield", "admin");
      await addMember("Sam Member");
      const [client] = await db<{ id: string }[]>`
        insert into clients (workspace_id, name) values (${workspace.id}, ${`${long} Client`}) returning id`;
      await db`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${client!.id}, ${`${long} Project`}, '#2563eb')`;
      await db`insert into tags (workspace_id, name) values (${workspace.id}, ${`${long} Tag`})`;
      await db`insert into time_entries (workspace_id, user_id, description, started_at, ended_at, duration_seconds)
        values (${workspace.id}, ${workspace.userId}, ${`${long} entry description`}, now() - interval '2 hours', now() - interval '1 hour', 3600)`;

      await db`insert into billable_rates (workspace_id, currency, rate_minor, effective_from) values
        (${workspace.id}, 'USD', 1000000000, '2025-01-01Z'), (${workspace.id}, 'USD', 999999999, '2026-06-01Z')`;

      for (const path of PAGES) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        await expect(page.locator("main h1")).toBeVisible();
        if (path === "/timesheet") await expect(page.getByLabel("Teammate")).toBeVisible();
        await expectNoHorizontalOverflow(page, `${path} at ${width}px`);
        await page.evaluate((font) => {
          document.documentElement.style.fontFamily = font;
        }, WIDE_FONT);
        await expectNoHorizontalOverflow(page, `${path} at ${width}px, wide font`);
      }
    });
  });
}
