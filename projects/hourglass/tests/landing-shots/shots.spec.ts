import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "../e2e/fixtures/account";

const OUT = join(import.meta.dirname, "../../src/app/(marketing)/shots");
const WEEK = "2026-03-09";
const DAY = 86_400_000;
/** Browser widths for the tracker and for the other two (a picture is shown at about the size it was taken), and the days that fit. */
const SIZES = [
  ["", 1280, 1440, 7],
  ["-tablet", 639, 767, 5],
  ["-phone", 375, 400, 2],
] as const;
const HEIGHT = 2000;

const PROJECTS = [
  ["Website", "Ash", "#2563eb"],
  ["Menus", "Luna", "#16a34a"],
  ["Booth", "Verde", "#db2777"],
  ["Studio admin", null, "#ea580c"],
] as const;

type Ids = Record<string, string>;
/** Day offset, start hour, minutes, description, project, billable, tag. */
type Row = readonly [number, number, number, string, (typeof PROJECTS)[number][0], boolean, string?];

const PLANNED: Row[] = [
  [0, 9, 150, "Homepage layout", "Website", true],
  [0, 13, 90, "Menu proofs", "Menus", true],
  [0, 15, 45, "Invoices", "Studio admin", false],
  [1, 9, 210, "Booking page", "Website", true],
  [1, 14, 120, "Panel drawings", "Booth", true],
  [2, 9, 180, "Sign mock-ups", "Menus", true],
  [2, 13, 135, "Panel graphics", "Booth", true],
  [2, 16, 30, "Planning", "Studio admin", false],
  [3, 9, 240, "Mobile layouts", "Website", true],
  [3, 14, 75, "Print check", "Menus", true],
  [4, 9, 120, "Client review", "Website", true],
  [4, 12, 105, "Supplier calls", "Booth", true],
  [4, 15, 60, "Week wrap-up", "Studio admin", false],
  [6, 17, 75, "Invoices", "Studio admin", false],
  [6, 19, 60, "Photo selection", "Website", true],
];
/** A teammate's week, so the report has people to split by. */
const TEAMMATE: Row[] = [
  [0, 10, 240, "Form fields", "Website", true],
  [1, 10, 180, "Allergen icons", "Menus", true],
  [3, 10, 150, "Form errors", "Website", true],
];

const RECENT: Row[] = [
  [0, 13, 45, "Hotel review call", "Website", true, "meeting"],
  [0, 11, 90, "Second proof", "Menus", true, "design"],
  [0, 9, 105, "Booking page", "Website", true, "design"],
  [-1, 14, 120, "Panel drawings", "Booth", true, "design"],
  [-1, 9, 30, "Plan the week", "Studio admin", false],
];

async function seed(db: postgres.Sql, ws: Workspace, teammate: string) {
  await db`update "user" set name = 'Maya Reyes' where id = ${ws.userId}`;
  const projects: Ids = {};
  for (const [name, client, color] of PROJECTS) {
    const [c] = client ? await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${ws.id}, ${client}) returning id` : [];
    const [p] = await db<{ id: string }[]>`insert into projects (workspace_id, client_id, name, color) values (${ws.id}, ${c?.id ?? null}, ${name}, ${color}) returning id`;
    projects[name] = p!.id;
  }
  const tags: Ids = {};
  for (const t of await db<{ id: string; name: string }[]>`insert into tags (workspace_id, name) values (${ws.id}, 'design'), (${ws.id}, 'meeting') returning id, name`) tags[t.name] = t.id;
  const today = Date.parse(new Date().toISOString().slice(0, 10));
  for (const [base, rows, user] of [[Date.parse(WEEK), PLANNED, ws.userId], [Date.parse(WEEK), TEAMMATE, teammate], [today, RECENT, ws.userId]] as const) {
    for (const [day, hour, minutes, description, project, billable, tag] of rows) {
      const start = base + day * DAY + hour * 3_600_000;
      const [e] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, project_id, description, billable, started_at, ended_at, duration_seconds)
        values (${ws.id}, ${user}, ${projects[project]!}, ${description}, ${billable}, ${new Date(start)}, ${new Date(start + minutes * 60_000)}, ${minutes * 60}) returning id`;
      if (tag) await db`insert into time_entry_tags (time_entry_id, tag_id, workspace_id) values (${e!.id}, ${tags[tag]!}, ${ws.id})`;
    }
  }
  await db`insert into time_entries (workspace_id, user_id, project_id, description, billable, started_at)
    values (${ws.id}, ${ws.userId}, ${projects["Menus"]!}, 'Window lettering, final colors', true, now() - interval '47 minutes 12 seconds')`;
}

/** Chromium writes the WebP itself, so no image package is needed. */
async function save(browser: Browser, png: Buffer, name: string) {
  const page = await browser.newPage({ storageState: undefined });
  const webp = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.86);
  }, `data:image/png;base64,${png.toString("base64")}`);
  await page.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${name}.webp`), Buffer.from(webp.slice(webp.indexOf(",") + 1), "base64"));
}

/** The elements together, with up to `padding` of the page around them. */
async function framed(elements: Locator[], padding = 24) {
  const boxes = await Promise.all(elements.map(async (el) => (await el.boundingBox())!));
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const pad = Math.min(left, padding);
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: left - pad, y: top - pad, width: right - left + 2 * pad, height: bottom - top + 2 * pad };
}

/** Narrows the window until the timesheet ends right after its nth day instead of cutting through the next one. */
async function endAfterDay(page: Page, scroller: Locator, width: number, days: number) {
  const right = async (el: Locator) => el.evaluate((e) => e.getBoundingClientRect().right);
  await expect(scroller).toBeVisible();
  const spare = (await right(scroller)) - (await right(scroller.getByRole("columnheader").nth(days)));
  await page.setViewportSize({ width: Math.round(width - spare), height: HEIGHT });
}

for (const theme of ["light", "dark"] as const) {
  test.describe(theme, () => {
    test.use({ colorScheme: theme, workspaceName: "Juniper Studio" });

    test(`pictures, ${theme}`, async ({ page, browser, db, workspace, addMember }) => {
      await seed(db, workspace, (await addMember("Theo Lind")).userId);
      for (const [suffix, trackerWidth, width, days] of SIZES) {
        await page.setViewportSize({ width: trackerWidth, height: 720 });
        await page.goto("/tracker");
        await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
        await page.waitForLoadState("networkidle");
        // A narrow picture ends under a whole entry, not through one.
        const entry = (await page.getByTestId("entry-row").nth(suffix === "-phone" ? 0 : 2).boundingBox())!;
        const clip = { x: 0, y: 0, width: trackerWidth, height: suffix ? entry.y + entry.height : 720 };
        await save(browser, await page.screenshot({ clip }), `tracker${suffix}-${theme}`);

        await page.setViewportSize({ width, height: HEIGHT });
        await page.goto(`/timesheet?week=${WEEK}`);
        await expect(page.getByTestId("timesheet-row")).toHaveCount(PROJECTS.length);
        const scroller = page.locator("[data-slot=table-container]");
        if (suffix) await endAfterDay(page, scroller, width, days);
        await page.waitForLoadState("networkidle");
        await save(browser, await page.screenshot({ clip: await framed([scroller.locator("..")]) }), `timesheet${suffix}-${theme}`);

        await page.setViewportSize({ width: suffix === "-phone" ? 375 : width, height: HEIGHT });
        await page.goto(`/reports/summary?from=${WEEK}&to=2026-03-15&group=project&sub=user`);
        for (const name of ["Website", "Menus"]) await page.getByTestId("summary-table").getByRole("button", { name }).click();
        await expect(page.getByTestId("summary-child-row")).toHaveCount(4);
        await page.mouse.move(0, 0);
        await page.waitForLoadState("networkidle");
        const table = page.getByTestId("summary-table");
        const report = [page.getByTestId("summary-chart"), table, ...(suffix ? [] : [page.getByTestId("summary-donut")])];
        // 12 is the gap between the report's blocks: more would show a slice of the filters above and of the note below.
        await save(browser, await page.screenshot({ clip: await framed(report, 12) }), `reports${suffix}-${theme}`);
      }
    });
  });
}
