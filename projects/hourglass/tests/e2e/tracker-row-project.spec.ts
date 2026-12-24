import type { Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, test } from "./fixtures/account";

// CLK-205 (docs/design/tracker.md section 7): at desktop width the entry row shows the project name in full; the client
// gives way first. Columns stay aligned, and the description keeps its 12rem floor.
const REM = 16;

const ROWS = [
  { description: "Team sync", project: "Menu and signage", client: "Harbor Coffee" },
  { description: "Homepage hero and navigation, first review round", project: "Website redesign", client: "Linden Hotel Group" },
  { description: "Booth layout", project: "Trade show kit", client: "Verde Outdoor" },
  { description: "Annual report", project: "Menu and signage", client: "Harbor Coffee Roasters and Provisions Limited" },
];

async function seedRows(db: postgres.Sql, workspaceId: string, userId: string) {
  const today = new Date().toISOString().slice(0, 10);
  for (const [i, row] of ROWS.entries()) {
    const [client] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspaceId}, ${row.client}) returning id`;
    const [project] = await db<{ id: string }[]>`
      insert into projects (workspace_id, client_id, name, color) values (${workspaceId}, ${client!.id}, ${row.project}, '#2563eb') returning id`;
    const start = new Date(`${today}T0${ROWS.length - i}:00:00Z`);
    await db`insert into time_entries (workspace_id, user_id, description, project_id, started_at, ended_at, duration_seconds)
      values (${workspaceId}, ${userId}, ${row.description}, ${project!.id}, ${start}, ${new Date(start.getTime() + 1_800_000)}, 1800)`;
  }
}

const isClipped = (el: Locator) => el.evaluate((node) => node.scrollWidth > node.clientWidth);

/** The day card is `content-visibility: auto`, so its boxes appear a frame after the rows do. */
async function box(el: Locator) {
  await expect.poll(() => el.boundingBox()).not.toBeNull();
  return (await el.boundingBox())!;
}

async function listWidth(page: Page) {
  return (await box(page.getByTestId("entry-day").first().locator("ul"))).width;
}

for (const theme of ["light", "dark"] as const) {
  for (const [width, label] of [[1440, "list >= 1080px"], [1280, "list 900-1080px"]] as const) {
    test.describe(`${theme}, ${width}px wide (${label})`, () => {
      test.use({ viewport: { width, height: 800 }, colorScheme: theme, timezoneId: "UTC" });

      test.beforeEach(async ({ db, workspace, page }) => {
        await seedRows(db, workspace.id, workspace.userId);
        await page.goto("/tracker");
        await expect(page.getByTestId("entry-row")).toHaveCount(ROWS.length);
        await page.evaluate(() => document.fonts.ready);
      });

      test("the list container sits in the band this test is about", async ({ page }) => {
        const w = await listWidth(page);
        if (width === 1440) expect(w).toBeGreaterThanOrEqual(1080);
        else {
          expect(w).toBeGreaterThanOrEqual(900);
          expect(w).toBeLessThan(1080);
        }
      });

      test("every project name shows in full; only the client truncates", async ({ page }) => {
        const rows = page.getByTestId("entry-row");
        for (const [i, row] of ROWS.entries()) {
          const name = rows.nth(i).getByTestId("project-name");
          await expect(name).toHaveText(row.project);
          expect(await isClipped(name), `${row.project} is cut off`).toBe(false);
        }
        const longClient = rows.nth(3).getByTestId("project-client");
        await expect.poll(() => isClipped(longClient), { message: "a client longer than the slot truncates" }).toBe(true);
      });

      test("project and tag columns start at the same x in every row", async ({ page }) => {
        const rows = page.getByTestId("entry-row");
        for (const testId of ["project-picker", "tag-picker"]) {
          const xs = await Promise.all(ROWS.map(async (_, i) => (await box(rows.nth(i).getByTestId(testId))).x));
          for (const x of xs) expect(Math.abs(x - xs[0]!), `${testId} x positions ${xs.join(", ")}`).toBeLessThanOrEqual(1);
        }
      });

      test("the pickers stay on the description's line", async ({ page }) => {
        const rows = page.getByTestId("entry-row");
        for (const [i, row] of ROWS.entries()) {
          const description = (await box(rows.nth(i).getByTitle("Edit description")));
          const picker = (await box(rows.nth(i).getByTestId("project-picker")));
          expect(Math.abs(picker.y + picker.height / 2 - (description.y + description.height / 2)), row.description).toBeLessThan(8);
          expect(picker.x).toBeGreaterThanOrEqual(description.x + description.width);
        }
      });

      test("the label carries the full title and the accessible name is unchanged", async ({ page }) => {
        const picker = page.getByTestId("entry-row").nth(3).getByTestId("project-picker");
        await expect(picker).toHaveAttribute("title", `${ROWS[3]!.project} · ${ROWS[3]!.client}`);
        await expect(picker).toHaveAttribute("aria-label", `Project: ${ROWS[3]!.project}, ${ROWS[3]!.client}. Change`);
        await expect(page.getByTestId("entry-row").nth(3).getByRole("button", { name: `Project: ${ROWS[3]!.project}, ${ROWS[3]!.client}. Change` })).toBeVisible();
      });
    });
  }
}

// 1354 puts the list at 1080px, the narrowest container of the wide tier, where the pickers have the least room.
for (const width of [1440, 1354]) {
  test.describe(`${width}px wide: the description keeps 12rem`, () => {
    test.use({ viewport: { width, height: 800 }, timezoneId: "UTC" });

    test("the description is never narrower than 12rem and the pickers never wrap under it", async ({ page, db, workspace }) => {
      await seedRows(db, workspace.id, workspace.userId);
      await page.goto("/tracker");
      expect(await listWidth(page)).toBeGreaterThanOrEqual(1080);
      const rows = page.getByTestId("entry-row");
      for (let i = 0; i < ROWS.length; i++) {
        const description = await box(rows.nth(i).getByTitle("Edit description"));
        const picker = await box(rows.nth(i).getByTestId("project-picker"));
        expect(description.width, ROWS[i]!.description).toBeGreaterThanOrEqual(12 * REM - 1);
        expect(Math.abs(picker.y + picker.height / 2 - (description.y + description.height / 2)), ROWS[i]!.description).toBeLessThan(8);
      }
    });
  });
}
