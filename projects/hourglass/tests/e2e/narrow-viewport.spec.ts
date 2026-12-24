import { type Page } from "@playwright/test";
import { expect, test } from "./fixtures/account";

// Regression row A4: at 375 px nothing scrolls sideways. Tables may scroll inside their own box, but the page itself
// must never be wider than the viewport. Each page is filled with long names so the widest layout is exercised.
test.use({ viewport: { width: 375, height: 812 } });

async function expectNoHorizontalOverflow(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect.soft(scrollWidth, `${path}: page is ${scrollWidth - innerWidth}px wider than the 375px viewport`).toBeLessThanOrEqual(innerWidth);
}

test("A4: owner pages don't scroll sideways at 375px", async ({ page, db, workspace, addMember }) => {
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

  for (const path of ["/team", "/tracker", "/clients", "/projects", "/tags", "/settings"]) {
    await expectNoHorizontalOverflow(page, path);
  }
});
