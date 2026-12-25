// CLK-225: the timer bar keeps every control inside its card at every width, with the longest things it can hold: a long
// project, client and description, several tags, the billable flag, a three-digit elapsed time and the 12-hour style.
// Every state is measured box by box against its card, from a phone to a wide screen. The sidebar is open from 768px.
import type { Locator, Page, Route } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { isStopOf } from "./helpers";

const LONG = "Extraordinarily Long Name For Layout Testing";
const TAGS = ["one", "two", "three"].map((n) => `${LONG} Tag ${n}`);
// Stands in for a phone whose fallback font is wider than this machine's (CLK-326).
const WIDE_FONT = 'Verdana, "DejaVu Sans", sans-serif';
// Every 40px, and both sides of each width where the sidebar or a single row of the bar begins.
const WIDTHS = [...new Set([...Array.from({ length: 33 }, (_, i) => 320 + i * 40), 375, 639, 767, 768, 900, 1023, 1024, 1100, 1151, 1152, 1251, 1252, 1279, 1280, 1371, 1372])].sort((a, b) => a - b);

test.use({ viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ db, workspace }) => {
  await db`update "user" set time_format = '12h' where id = ${workspace.userId}`;
  const [client] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, ${`${LONG} Client`}) returning id`;
  await db`insert into projects (workspace_id, client_id, name, color, billable_by_default)
    values (${workspace.id}, ${client!.id}, ${`${LONG} Project`}, '#2563eb', true)`;
  for (const name of TAGS) await db`insert into tags (workspace_id, name) values (${workspace.id}, ${name})`;
});

const bar = (page: Page) => page.getByTestId("timer-bar");
const strip = (page: Page) => page.getByTestId("timer-running-strip");

async function seedRunning(db: postgres.Sql, workspace: Workspace): Promise<string> {
  const [project] = await db<{ id: string }[]>`select id from projects where workspace_id = ${workspace.id}`;
  const [entry] = await db<{ id: string }[]>`
    insert into time_entries (workspace_id, user_id, description, project_id, billable, started_at)
    values (${workspace.id}, ${workspace.userId}, ${`${LONG} entry ${LONG}`}, ${project!.id}, true, date_trunc('second', now()) - interval '124 hours') returning id`;
  await db`insert into time_entry_tags (time_entry_id, tag_id, workspace_id) select ${entry!.id}, id, workspace_id from tags where workspace_id = ${workspace.id}`;
  return entry!.id;
}

async function pickProjectAndTags(page: Page) {
  await bar(page).getByTestId("project-picker").click();
  await page.getByRole("option", { name: `${LONG} Project` }).click();
  await bar(page).getByTestId("tag-picker").click();
  for (const name of TAGS) await page.getByRole("option", { name }).click();
  await page.keyboard.press("Escape");
}

/** What is wrong with the bar's layout now, in words. Nothing is wrong when the list is empty. */
function misfits(page: Page): Promise<string[]> {
  return bar(page).evaluate((section) => {
    const found: string[] = [];
    const nameOf = (el: HTMLElement) => el.getAttribute("aria-label")?.split(/[:.]/)[0] ?? el.dataset.testid ?? el.textContent?.trim() ?? el.tagName;
    const cards = [section.querySelector('input[aria-label="Description"]')!.closest<HTMLElement>(".rounded-lg")!, section.querySelector<HTMLElement>('[data-testid="timer-running-strip"]')];
    for (const card of cards) {
      if (!card) continue;
      const box = card.getBoundingClientRect();
      const controls = [...card.querySelectorAll<HTMLElement>('input, button, [data-testid="timer-elapsed"], [data-testid="end-day-offset"]')];
      const rects = controls.map((el) => el.getBoundingClientRect());
      controls.forEach((el, i) => {
        const r = rects[i]!;
        const out = Math.max(r.right - box.right, box.left - r.left, r.bottom - box.bottom, box.top - r.top);
        if (out > 0.5) found.push(`${nameOf(el)} is ${Math.round(out)}px outside its card`);
        for (let j = i + 1; j < controls.length; j++) {
          const other = controls[j]!;
          if (el.contains(other) || other.contains(el)) continue;
          const [a, b] = [r, rects[j]!];
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5)
            found.push(`${nameOf(el)} overlaps ${nameOf(other)}`);
        }
      });
    }
    // The fields of a fixed width keep it, so a date or a time is never cut off.
    for (const [label, width] of [["Date", 144], ["Duration", 112], ["Start time", 64], ["End time", 64]] as const) {
      const field = section.querySelector(`input[aria-label="${label}"]`);
      if (field && field.getBoundingClientRect().width < width - 0.5) found.push(`${label} is squeezed to ${Math.round(field.getBoundingClientRect().width)}px`);
    }
    // The words on the pickers stay inside their buttons.
    for (const trigger of section.querySelectorAll<HTMLElement>('[data-testid="project-picker"], [data-testid="tag-picker"]')) {
      if (trigger.scrollWidth > trigger.clientWidth) found.push(`${nameOf(trigger)} spills ${trigger.scrollWidth - trigger.clientWidth}px`);
    }
    // A chosen project and its client keep a few letters each.
    for (const part of section.querySelectorAll<HTMLElement>('[data-testid="project-name"], [data-testid="project-client"]')) {
      if (part.getBoundingClientRect().width < 32) found.push(`${part.dataset.testid} is squeezed to ${Math.round(part.getBoundingClientRect().width)}px`);
    }
    const main = document.querySelector("main")!;
    if (main.scrollWidth > main.clientWidth) found.push(`the page scrolls sideways by ${main.scrollWidth - main.clientWidth}px`);
    return found;
  });
}

async function expectFitAtEveryWidth(page: Page, state: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect.soft(await misfits(page), `${state} at ${width}px`).toEqual([]);
  }
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate((font) => void (document.documentElement.style.fontFamily = font), WIDE_FONT);
    expect.soft(await misfits(page), `${state} at ${width}px, wide font`).toEqual([]);
    await page.evaluate(() => void (document.documentElement.style.fontFamily = ""));
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

const manualMode = (page: Page) => bar(page).getByRole("button", { name: "Manual mode" });

test("an idle bar with nothing picked fits at every width, in both modes", async ({ page }) => {
  await page.goto("/tracker");
  await expect(bar(page).getByRole("button", { name: "Start", exact: true })).toBeEnabled();
  await expectFitAtEveryWidth(page, "idle");
  await manualMode(page).click();
  await expectFitAtEveryWidth(page, "manual, idle");
});

test("a running timer fits at every width, in timer mode and in manual mode", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace);
  await page.goto("/tracker");
  await expect(bar(page).getByRole("button", { name: "Stop" })).toBeEnabled();
  await expectFitAtEveryWidth(page, "running");
  await manualMode(page).click();
  await expect(strip(page)).toBeVisible();
  await expectFitAtEveryWidth(page, "manual with a running timer");
});

test("the manual row fits at every width, with an end on the next day", async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await pickProjectAndTags(page);
  await bar(page).getByLabel("Start time").fill("23:00");
  await bar(page).getByLabel("End time").fill("01:00");
  await expect(bar(page).getByTestId("end-day-offset")).toBeVisible();
  await expectFitAtEveryWidth(page, "manual");
});

test("after a Stop with no answer the bar fits at every width, in both modes", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tracker");
  let held: Route | undefined;
  await page.route("**/tracker/stop", (route) => {
    if (!isStopOf(route.request(), id)) return route.fallback();
    held = route;
  });
  await bar(page).getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => held !== undefined).toBe(true);
  // What is typed while the Stop is out stays in the bar, under the line saying the old timer may still run.
  await bar(page).getByLabel("Description").fill(`${LONG} next ${LONG}`);
  await pickProjectAndTags(page);
  await held!.abort();
  await expect(page.getByTestId("timer-still-running")).toBeVisible();
  await expectFitAtEveryWidth(page, "no answer");
  await manualMode(page).click();
  await expectFitAtEveryWidth(page, "no answer, manual");
});

/** Whether a click in the middle of `target` would reach it, and not something lying over it. */
const clickable = (target: Locator) =>
  target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });

test("in manual mode the overlap question leaves the running timer's Stop free", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace);
  await page.goto("/tracker");
  await manualMode(page).click();
  await bar(page).getByLabel("Start time").fill("00:00");
  await bar(page).getByLabel("End time").fill("00:01");
  await bar(page).getByRole("button", { name: "Add", exact: true }).click();
  const question = page.getByTestId("entry-confirm");
  await expect(question).toBeVisible();
  const stop = strip(page).getByRole("button", { name: "Stop" });
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await stop.scrollIntoViewIfNeeded();
    await expect.poll(() => clickable(stop), { message: `Stop at ${width}px` }).toBe(true);
  }
  await stop.click();
  await expect.poll(async () => (await db`select 1 from time_entries where workspace_id = ${workspace.id} and ended_at is null`).length).toBe(0);
});
