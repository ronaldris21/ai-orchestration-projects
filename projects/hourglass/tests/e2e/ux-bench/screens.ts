// Every screen at every viewport and theme: a screenshot, axe, and the KPIs read from the page.
import AxeBuilder from "@axe-core/playwright";
import type { Browser, BrowserContextOptions, Page } from "@playwright/test";
import { join } from "node:path";
import { blockFidelity, type Metrics, type Shot, tallyAxe, type TimedEntry, unionArea } from "../../../scripts/lib/ux-bench";
import { config, type Screen } from "./config";
import { drawnBlocks, layoutBoxes, openPicker, settle, smallTargets, spacingOnGrid, styleCounts, Unavailable, zoomToEnd } from "./page";
import type { Seeded } from "./seed";

export type ScreenKpis = Pick<Metrics, "shots" | "axe" | "smallTargets" | "utilizationPct" | "styles" | "blockFidelity" | "spacing4px">;

const BEFORE = {
  openPicker: async (page: Page) => void (await openPicker(page)),
  zoomIn: (page: Page) => zoomToEnd(page, "zoomIn"),
  zoomOut: (page: Page) => zoomToEnd(page, "zoomOut"),
};

type Viewport = keyof typeof config.viewports;

/** The seeded entries as of now: the running one grows until it is measured. */
const timed = ({ entries, running }: Seeded): TimedEntry[] => [...entries, { ...running, minutes: (Date.now() - running.since.getTime()) / 60_000 }];

async function capture(page: Page, screen: Screen, key: string, outDir: string): Promise<Shot> {
  await settle(page);
  if (screen.before) {
    await BEFORE[screen.before](page);
    await settle(page);
  }
  const file = `screens/${key.replace("@", "-")}.png`;
  await page.screenshot({ path: join(outDir, file), animations: "disabled", caret: "hide" });
  const { violations } = await new AxeBuilder({ page }).analyze();
  const axe = violations.map((v) => ({ id: v.id, impact: v.impact ?? "minor", nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }));
  return { status: "ok", file, axe, smallTargets: await smallTargets(page) };
}

/** The KPIs that only make sense on the calendar itself, which every variant has. */
async function calendarKpis(page: Page, view: "week" | "day", viewport: Viewport, theme: string, shot: Shot, kpis: ScreenKpis) {
  if (view === "week") kpis.smallTargets[viewport] = shot.smallTargets!;
  if (viewport !== "desktop") return;
  const { boxes, toolbar } = await layoutBoxes(page);
  const size = config.viewports.desktop;
  kpis.utilizationPct[view] = Math.round((unionArea(boxes, size) / (size.width * size.height)) * 1000) / 10;
  kpis.utilizationPct.toolbarFound &&= toolbar;
  if (view !== "week") return;
  kpis.styles[theme] = await styleCounts(page);
  if (theme === "light") kpis.spacing4px = await spacingOnGrid(page);
}

export async function captureScreens(browser: Browser, context: BrowserContextOptions, seeded: Seeded, outDir: string): Promise<ScreenKpis> {
  const kpis: ScreenKpis = { shots: {}, axe: tallyAxe([]), smallTargets: { desktop: null, mobile: null }, utilizationPct: { week: null, day: null, toolbarFound: true }, styles: {}, blockFidelity: null, spacing4px: null };
  const calendarAxe: NonNullable<Shot["axe"]>[] = [];
  for (const screen of config.screens) {
    for (const viewport of Object.keys(config.viewports) as Viewport[]) {
      for (const theme of config.themes) {
        const key = `${screen.id}@${viewport}-${theme}`;
        // A context per shot: a zoom level or theme a variant stores in the browser can't carry into the next one.
        const ctx = await browser.newContext({ ...context, viewport: config.viewports[viewport], colorScheme: theme });
        const page = await ctx.newPage();
        try {
          await page.goto(screen.path.replace(/\{(\w+)\}/g, (_, name: string) => seeded.vars[name]!));
          const shot = await capture(page, screen, key, outDir);
          kpis.shots[key] = shot;
          if (screen.blocks) shot.blocks = blockFidelity(await drawnBlocks(page), timed(seeded), config.minBlockPx);
          if (screen.calendar) {
            calendarAxe.push(shot.axe!);
            await calendarKpis(page, screen.calendar, viewport, theme, shot, kpis);
          }
        } catch (err) {
          kpis.shots[key] = { status: err instanceof Unavailable ? "unavailable" : "failed", reason: (err as Error).message.split("\n")[0] };
        } finally {
          await ctx.close();
        }
        console.log(`ux-bench: ${key} ${kpis.shots[key]!.status}`);
      }
    }
  }
  kpis.axe = tallyAxe(calendarAxe);
  const measured = Object.values(kpis.shots).flatMap((s) => (s.blocks ? [s.blocks] : []));
  if (measured.length) kpis.blockFidelity = measured.reduce((a, b) => ({ passing: a.passing + b.passing, total: a.total + b.total, unmatched: a.unmatched + b.unmatched }));
  return kpis;
}
