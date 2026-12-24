// F1 to F5, the five things a user does on the calendar. Each is recorded on video; a control the screen does not have
// makes its flow "unavailable", an outcome that does not happen makes it "failed".
import { expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { cls, type Flow } from "../../../scripts/lib/ux-bench";
import { config } from "./config";
import { toGif, toMp4 } from "./media";
import { find, need, recordShifts, settle, shifts, Unavailable } from "./page";

export type Steps = { page: Page; click: (target: { click: () => Promise<void> }) => Promise<void>; result: Partial<Flow> & { cls?: number } };

export const PACE_MS = 600;
const NEW_ENTRY = "Created by ux-bench";
const headers = (page: Page) => page.locator(config.marks.dayHeader).filter({ visible: true });
const headerText = async (page: Page) => (await headers(page).allInnerTexts()).join("|");
const changed = (page: Page, before: string) => expect.poll(() => headerText(page), { message: "the grid did not move" }).not.toBe(before);

async function lastWeek({ page, click, result }: Steps) {
  const trigger = await need(page, "dateTrigger");
  const before = await headerText(page);
  const seen = (await shifts(page)).length;
  await click(trigger);
  const dialog = page.getByRole("dialog").filter({ visible: true }).first();
  await click(await need(dialog, "lastWeek"));
  await changed(page, before);
  await settle(page);
  result.cls = cls((await shifts(page)).slice(seen));
}

async function zoom({ page, click }: Steps) {
  const zoomIn = await need(page, "zoomIn");
  const zoomOut = await need(page, "zoomOut");
  const block = page.locator(config.marks.entry).filter({ visible: true }).first();
  const height = async () => (await block.boundingBox())?.height ?? 0;
  const before = await height();
  await click(zoomIn);
  await click(zoomIn);
  await expect.poll(height, { message: "zooming in did not grow the blocks" }).toBeGreaterThan(before);
  for (let i = 0; i < 3; i++) await click(zoomOut);
}

async function views({ page, click }: Steps) {
  await click(await need(page, "day"));
  await expect(headers(page), "Day did not show one day").toHaveCount(1);
  await click(await need(page, "week"));
  await expect(headers(page), "Week did not show seven days").toHaveCount(7);
  for (const direction of ["previous", "next"] as const) {
    const before = await headerText(page);
    await click(await need(page, direction));
    await changed(page, before);
  }
}

/** A point in the grid with no entry or control under it, starting from the weekend columns. */
const emptySlot = (page: Page) =>
  page.evaluate(({ grid, entry, dayHeader }) => {
    const area = document.querySelector(grid)?.getBoundingClientRect();
    if (!area) return null;
    for (const header of [...document.querySelectorAll(dayHeader)].reverse()) {
      const h = header.getBoundingClientRect();
      for (const down of [120, 200, 280, 360]) {
        const x = h.left + h.width / 2;
        const y = h.bottom + down;
        const hit = y < Math.min(area.bottom - 80, innerHeight - 80) ? document.elementFromPoint(x, y) : null;
        if (hit?.closest(grid) && !hit.closest(`${entry}, ${dayHeader}, a, button`)) return { x, y };
      }
    }
    return null;
  }, config.marks);

/** A click on the slot, else a 60 px drag over it: whichever opens a dialog is how this UI creates an entry. */
async function openCreate(page: Page, at: { x: number; y: number }) {
  const dialog = page.getByRole("dialog").filter({ visible: true }).first();
  const opened = () => dialog.waitFor({ timeout: 2000 }).then(() => true, () => false);
  await page.mouse.click(at.x, at.y);
  if (await opened()) return dialog;
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 60, { steps: 8 });
  await page.mouse.up();
  if (await opened()) return dialog;
  throw new Unavailable("clicking or dragging an empty slot opened no dialog");
}

async function create({ page, click }: Steps) {
  const slot = await emptySlot(page);
  if (!slot) throw new Unavailable("no empty slot in the time grid");
  let dialog = page.locator("body");
  await click({ click: async () => void (dialog = await openCreate(page, slot)) });
  const description = (await find(dialog, "description")) ?? dialog.getByRole("textbox").first();
  await description.fill(NEW_ENTRY);
  await click(await need(dialog, "save"));
  const entry = page.locator(config.marks.entry);
  const created = entry.filter({ hasText: NEW_ENTRY }).or(entry.and(page.locator(`[aria-label*="${NEW_ENTRY}"]`)));
  await expect(created, "the new entry is not on the grid").toHaveCount(1);
}

/** Presses Tab until the focused element is inside `selector`; returns the presses, or fails after `limit`. */
async function tabTo(page: Page, selector: string, limit: number) {
  for (let presses = 0; presses <= limit; presses++) {
    if (await page.evaluate((s) => !!document.activeElement?.closest(s), selector)) return presses;
    await page.keyboard.press("Tab");
    await page.waitForTimeout(80);
  }
  throw new Error(`${selector} not reachable in ${limit} Tab presses`);
}

async function keyboard({ page, result }: Steps) {
  await need(page, "dateTrigger");
  const toTrigger = await tabTo(page, config.controls.dateTrigger.css!, 80);
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog").filter({ visible: true });
  await expect(dialog, "Enter did not open the picker").toHaveCount(1);
  const toDay = await tabTo(page, "[role=gridcell]", 40);
  for (const key of ["ArrowRight", "Enter", "Escape"]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(PACE_MS);
  }
  await expect(dialog, "Escape did not close the picker").toHaveCount(0);
  result.tabs = toTrigger + toDay;
}

const FLOWS = [
  { id: "F1", title: "Pick Last week", run: lastWeek },
  { id: "F2", title: "Zoom in twice, out three times", run: zoom },
  { id: "F3", title: "Week, Day, Week, previous, next", run: views },
  { id: "F4", title: "Create an entry from an empty slot", run: create },
  { id: "F5", title: "Keyboard only: open the date field, pick a day, Escape", run: keyboard },
];

export type Recorded = { id: string; title: string; run: (steps: Steps) => Promise<void> };

export async function record(browser: Browser, context: BrowserContextOptions, path: string, outDir: string, flow: Recorded) {
  const size = config.viewports.desktop;
  const raw = join(outDir, "flows", `.${flow.id}`);
  const ctx = await browser.newContext({ ...context, viewport: size, colorScheme: "light", reducedMotion: "no-preference", recordVideo: { dir: raw, size } });
  await recordShifts(ctx);
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  let clicks = 0;
  const steps: Steps = {
    page,
    result: {},
    click: async (target) => {
      await target.click();
      clicks += 1;
      await page.waitForTimeout(PACE_MS);
    },
  };
  let outcome: Pick<Flow, "status" | "reason">;
  try {
    await page.goto(path);
    await settle(page);
    await page.waitForTimeout(PACE_MS);
    await flow.run(steps);
    await page.waitForTimeout(PACE_MS * 2);
    outcome = { status: "ok" };
  } catch (err) {
    outcome = { status: err instanceof Unavailable ? "unavailable" : "failed", reason: (err as Error).message.split("\n")[0] };
  }
  const video = page.video()!;
  await ctx.close();
  const files: Pick<Flow, "video" | "gif"> = {};
  // An unavailable flow's video is dropped; a failed one keeps it to show where it stopped.
  if (outcome.status !== "unavailable") {
    const webm = join(raw, "flow.webm");
    await video.saveAs(webm);
    files.video = `flows/${flow.id}.mp4`;
    files.gif = `flows/${flow.id}.gif`;
    toMp4(webm, join(outDir, files.video));
    toGif(webm, join(outDir, files.gif));
  }
  rmSync(raw, { recursive: true, force: true });
  return { ...outcome, ...files, clicks, ...steps.result };
}

export async function recordFlows(browser: Browser, context: BrowserContextOptions, path: string, outDir: string) {
  const flows: Record<string, Flow> = {};
  const clicks: Record<string, number | null> = {};
  let f1: number | null = null;
  let tabs: number | null = null;
  for (const flow of FLOWS) {
    const result = await record(browser, context, path, outDir, flow);
    const ok = result.status === "ok";
    const { cls: shifted, ...rest } = result;
    flows[flow.id] = { title: flow.title, ...rest, clicks: ok && flow.id !== "F5" ? result.clicks : undefined };
    if (flow.id !== "F5") clicks[flow.id] = ok ? result.clicks : null;
    if (flow.id === "F1" && ok) f1 = shifted ?? null;
    if (flow.id === "F5" && ok) tabs = result.tabs ?? null;
    console.log(`ux-bench: ${flow.id} ${result.status}${result.reason ? ` (${result.reason})` : ""}`);
  }
  return { flows, clicks, f1, tabs };
}
