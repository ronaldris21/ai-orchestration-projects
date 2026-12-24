// The whole capture against one running server: seed, screens, load shift, picker timing, flows.
import { chromium, type Browser, type BrowserContextOptions } from "@playwright/test";
import postgres from "postgres";
import { browserLaunch } from "../../../scripts/lib/browser";
import { cls, median, type Metrics } from "../../../scripts/lib/ux-bench";
import { config } from "./config";
import { recordFlows } from "./flows";
import { find, motionDurations, recordShifts, settle, shifts, timeToDialog, Unavailable } from "./page";
import { captureScreens } from "./screens";

export type Captured = Pick<Metrics, "shots" | "axe" | "smallTargets" | "utilizationPct" | "styles" | "blockFidelity" | "spacing4px" | "motionMs" | "alignmentShare" | "cls" | "pickerVisibleMs" | "f5TabPresses" | "clicks" | "flows">;

const PICKER_TRIALS = 5;

async function loadAndPickerTiming(browser: Browser, context: BrowserContextOptions, path: string) {
  // Motion on: these are the durations and the timings a user without a reduced-motion preference gets.
  const ctx = await browser.newContext({ ...context, viewport: config.viewports.desktop, colorScheme: "light", reducedMotion: "no-preference" });
  await recordShifts(ctx);
  const page = await ctx.newPage();
  await page.goto(path);
  await settle(page);
  await page.waitForTimeout(1000);
  const load = cls(await shifts(page));
  const motionMs = await motionDurations(page, "body");
  const trigger = await find(page, "dateTrigger");
  let pickerVisibleMs: number | null = null;
  if (trigger) {
    try {
      const samples: number[] = [];
      for (let i = 0; i < PICKER_TRIALS; i++) {
        samples.push(await timeToDialog(page, trigger));
        // The picker's own motion only shows while it is open.
        if (i === 0) for (const [ms, n] of Object.entries(await motionDurations(page, "[role=dialog]"))) motionMs[ms] = (motionMs[ms] ?? 0) + n;
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").filter({ visible: true }).waitFor({ state: "hidden" });
      }
      pickerVisibleMs = Math.round(median(samples) * 10) / 10;
    } catch (err) {
      if (!(err instanceof Unavailable)) console.log(`ux-bench: picker timing failed: ${(err as Error).message.split("\n")[0]}`);
    }
  }
  await ctx.close();
  return { load, pickerVisibleMs, motionMs };
}

export async function runBench(baseURL: string, databaseUrl: string, outDir: string): Promise<Captured> {
  const db = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  const { channel, launchOptions } = browserLaunch();
  const browser = await chromium.launch({ channel, ...launchOptions });
  try {
    const base: BrowserContextOptions = { baseURL, locale: "en-US", timezoneId: config.timezone, deviceScaleFactor: 1, reducedMotion: "reduce" };
    const signUp = await browser.newContext(base);
    const seeded = await config.seed(await signUp.newPage(), db);
    const { cookies } = await signUp.storageState();
    await signUp.close();
    // Cookies only, so every context starts with no stored theme or zoom.
    const context = { ...base, storageState: { cookies, origins: [] } };
    const path = config.calendarPath.replace("{monday}", seeded.vars.monday!);

    const screens = await captureScreens(browser, context, seeded, outDir);
    const { load, pickerVisibleMs, motionMs } = await loadAndPickerTiming(browser, context, path);
    // Flows last: F4 adds an entry.
    const { flows, clicks, f1, tabs } = await recordFlows(browser, context, path, outDir);
    return { ...screens, cls: { load, f1 }, pickerVisibleMs, motionMs, alignmentShare: "todo", f5TabPresses: tabs, clicks, flows };
  } finally {
    await browser.close();
    await db.end();
  }
}
