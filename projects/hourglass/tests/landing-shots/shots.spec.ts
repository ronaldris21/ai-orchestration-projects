import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Locator } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "../e2e/fixtures/account";

const OUT = join(import.meta.dirname, "../../src/app/(marketing)/shots");
const WEEK = "2026-03-09";
const DAY = 86_400_000;
const WIDE = { width: 1280, height: 720 };
const FULL = { width: 1440, height: 1600 };
const PHONE = { width: 375, height: 600 };
const PHONE_FULL = { width: 375, height: 1600 };

const PROJECTS = [
  ["Website redesign", "Linden", "#2563eb"],
  ["Menu boards", "Harbor", "#16a34a"],
  ["Trade show kit", "Verde", "#db2777"],
  ["Studio admin", null, "#ea580c"],
] as const;

type Ids = Record<string, string>;
/** Day offset, start hour, minutes, description, project, billable, tag. */
type Row = readonly [number, number, number, string, (typeof PROJECTS)[number][0], boolean, string?];

const PLANNED: Row[] = [
  [0, 9, 150, "Homepage layout", "Website redesign", true],
  [0, 13, 90, "Menu proofs", "Menu boards", true],
  [0, 15, 45, "Invoices", "Studio admin", false],
  [1, 9, 210, "Booking page", "Website redesign", true],
  [1, 14, 120, "Booth drawings", "Trade show kit", true],
  [2, 9, 180, "Sign mock-ups", "Menu boards", true],
  [2, 13, 135, "Booth graphics", "Trade show kit", true],
  [2, 16, 30, "Planning", "Studio admin", false],
  [3, 9, 240, "Mobile layouts", "Website redesign", true],
  [3, 14, 75, "Print check", "Menu boards", true],
  [4, 9, 120, "Client review", "Website redesign", true],
  [4, 12, 105, "Supplier calls", "Trade show kit", true],
  [4, 15, 60, "Week wrap-up", "Studio admin", false],
];

const RECENT: Row[] = [
  [0, 13, 45, "Hotel review call", "Website redesign", true, "meeting"],
  [0, 11, 90, "Second proof", "Menu boards", true, "design"],
  [0, 9, 105, "Booking page", "Website redesign", true, "design"],
  [-1, 14, 120, "Booth drawings", "Trade show kit", true, "design"],
  [-1, 9, 30, "Plan the week", "Studio admin", false],
];

async function seed(db: postgres.Sql, ws: Workspace) {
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
  for (const [base, rows] of [[Date.parse(WEEK), PLANNED], [today, RECENT]] as const) {
    for (const [day, hour, minutes, description, project, billable, tag] of rows) {
      const start = base + day * DAY + hour * 3_600_000;
      const [e] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, project_id, description, billable, started_at, ended_at, duration_seconds)
        values (${ws.id}, ${ws.userId}, ${projects[project]!}, ${description}, ${billable}, ${new Date(start)}, ${new Date(start + minutes * 60_000)}, ${minutes * 60}) returning id`;
      if (tag) await db`insert into time_entry_tags (time_entry_id, tag_id, workspace_id) values (${e!.id}, ${tags[tag]!}, ${ws.id})`;
    }
  }
  await db`insert into time_entries (workspace_id, user_id, project_id, description, billable, started_at)
    values (${ws.id}, ${ws.userId}, ${projects["Menu boards"]!}, 'Window lettering, final colors', true, now() - interval '47 minutes 12 seconds')`;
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

/** From the top of `first` to the bottom of `last`, with the page's own padding at the sides. */
async function band(first: Locator, last: Locator) {
  const top = (await first.boundingBox())!;
  const end = (await last.boundingBox())!;
  const pad = Math.min(top.x, 24);
  return { x: top.x - pad, y: top.y - pad, width: Math.max(top.width, end.x + end.width - top.x) + 2 * pad, height: end.y + end.height - top.y + 2 * pad };
}

for (const theme of ["light", "dark"] as const) {
  test.describe(theme, () => {
    test.use({ colorScheme: theme, workspaceName: "Juniper Studio" });

    test(`pictures, ${theme}`, async ({ page, browser, db, workspace }) => {
      await seed(db, workspace);
      for (const [size, tall, suffix] of [[WIDE, FULL, ""], [PHONE, PHONE_FULL, "-phone"]] as const) {
        await page.setViewportSize(size);
        await page.goto("/tracker");
        await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
        await page.waitForLoadState("networkidle");
        await save(browser, await page.screenshot(), `tracker${suffix}-${theme}`);

        await page.setViewportSize(tall);
        await page.goto(`/timesheet?week=${WEEK}`);
        await expect(page.getByTestId("timesheet-row")).toHaveCount(PROJECTS.length);
        await page.waitForLoadState("networkidle");
        const grid = page.locator("[data-slot=table-container]").locator("..");
        await save(browser, await page.screenshot({ clip: await band(grid, grid) }), `timesheet${suffix}-${theme}`);

        await page.goto(`/reports/summary?from=${WEEK}&to=2026-03-15`);
        await page.waitForLoadState("networkidle");
        const clip = await band(page.getByTestId("summary-totals"), page.getByTestId("summary-chart"));
        await save(browser, await page.screenshot({ clip }), `reports${suffix}-${theme}`);
      }
    });
  });
}
