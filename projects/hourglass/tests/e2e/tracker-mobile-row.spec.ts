import type { Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, test } from "./fixtures/account";

// CLK-160: below the desktop layout (1024 with the sidebar, 768, 375, 320) the entry row keeps its project and tags
// legible. A long project name truncates on a phone, and a tag chip is never squeezed below its first word (a one-word
// name stays whole). The tracker never scrolls sideways.
const ROWS = [
  { description: "Homepage hero and navigation, first review round", project: "Marketing website redesign phase two", client: "Rowan Hospitality Group", tags: ["billing", "consulting"] },
  { description: "Booth layout", project: "Trade show kit", client: "Verde Outdoor", tags: ["Quarterly reconciliation", "design", "urgent"] },
  { description: "Team sync", project: null, client: null, tags: ["meeting"] },
] as const;

async function seedRows(db: postgres.Sql, workspaceId: string, userId: string) {
  const today = new Date().toISOString().slice(0, 10);
  const tagIds = new Map<string, string>();
  for (const name of new Set(ROWS.flatMap((r) => r.tags))) {
    const [tag] = await db<{ id: string }[]>`insert into tags (workspace_id, name) values (${workspaceId}, ${name}) returning id`;
    tagIds.set(name, tag!.id);
  }
  for (const [i, row] of ROWS.entries()) {
    let projectId: string | null = null;
    if (row.project) {
      const [client] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspaceId}, ${row.client}) returning id`;
      const [project] = await db<{ id: string }[]>`
        insert into projects (workspace_id, client_id, name, color) values (${workspaceId}, ${client!.id}, ${row.project}, '#2563eb') returning id`;
      projectId = project!.id;
    }
    const start = new Date(`${today}T0${ROWS.length - i}:00:00Z`);
    const [entry] = await db<{ id: string }[]>`
      insert into time_entries (workspace_id, user_id, description, project_id, started_at, ended_at, duration_seconds)
      values (${workspaceId}, ${userId}, ${row.description}, ${projectId}, ${start}, ${new Date(start.getTime() + 1_800_000)}, 1800) returning id`;
    for (const tag of row.tags) {
      await db`insert into time_entry_tags (time_entry_id, tag_id, workspace_id) values (${entry!.id}, ${tagIds.get(tag)!}, ${workspaceId})`;
    }
  }
}

const isClipped = (el: Locator) => el.evaluate((node) => node.scrollWidth > node.clientWidth);
const widthOf = async (el: Locator) => (await el.evaluate((node) => node.getBoundingClientRect().width));

async function openTracker(page: Page) {
  await page.goto("/tracker");
  await expect(page.getByTestId("entry-row")).toHaveCount(ROWS.length);
  await page.evaluate(() => document.fonts.ready);
}

for (const width of [1024, 768, 375, 320]) {
  test.describe(`${width}px wide`, () => {
    test.use({ viewport: { width, height: 812 }, timezoneId: "UTC" });

    test.beforeEach(async ({ db, workspace, page }) => {
      await seedRows(db, workspace.id, workspace.userId);
      await openTracker(page);
    });

    test("a long project name truncates only when the row is a phone's width, and keeps room to read", async ({ page }) => {
      const name = page.getByTestId("entry-row").first().getByTestId("project-name");
      await expect(name).toHaveText(ROWS[0].project);
      await expect.poll(() => isClipped(name), { message: "the long name truncates on a phone" }).toBe(width <= 375);
      await expect.poll(() => widthOf(name), { message: "the visible part of the name" }).toBeGreaterThanOrEqual(120);
    });

    test("no tag chip is squeezed to a letter or two", async ({ page }) => {
      const chips = page.locator("[data-testid=tag-chip]:visible");
      await expect(chips).toHaveCount(ROWS.length);
      const count = await chips.count();
      for (let i = 0; i < count; i++) {
        const chip = chips.nth(i);
        const text = (await chip.textContent()) ?? "";
        if (!text.includes(" ")) await expect.poll(() => isClipped(chip), { message: `"${text}" is cut off` }).toBe(false);
        else await expect.poll(() => widthOf(chip), { message: `"${text}" is squeezed` }).toBeGreaterThanOrEqual(72);
      }
    });

    test("tags that do not fit are counted, not dropped", async ({ page }) => {
      const rows = page.getByTestId("entry-row");
      await expect(rows.nth(0).getByTestId("tag-chips")).toContainText("+1");
      await expect(rows.nth(1).getByTestId("tag-chips")).toContainText("+2");
      await expect(rows.nth(2).getByTestId("tag-chips")).not.toContainText("+");
    });

    test("the tracker does not scroll sideways", async ({ page }) => {
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    });
  });
}
