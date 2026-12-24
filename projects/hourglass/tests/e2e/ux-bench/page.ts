// Finding the contract's controls and reading the KPIs that live in the page.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import type { Box, DrawnBlock, LayoutShift } from "../../../scripts/lib/ux-bench";
import { config, type Control, type ControlName } from "./config";

/** A contract control that is not on the screen: its screen or flow is reported "unavailable", not failed. */
export class Unavailable extends Error {}

/** The first visible match of a control, or null. Entry blocks never count: their labels hold arbitrary text. */
export async function find(scope: Page | Locator, name: ControlName): Promise<Locator | null> {
  const control: Control = config.controls[name];
  const page = "page" in scope ? scope.page() : scope;
  let match = control.roles.map((role) => scope.getByRole(role, { name: control.name, exact: true })).reduce((a, b) => a.or(b));
  if (control.css) match = match.and(page.locator(control.css));
  match = match.and(page.locator(`:not(${config.marks.entry})`)).filter({ visible: true });
  return (await match.count()) > 0 ? match.first() : null;
}

export async function need(scope: Page | Locator, name: ControlName): Promise<Locator> {
  const found = await find(scope, name);
  if (!found) throw new Unavailable(`no ${name} control`);
  return found;
}

export async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
}

export async function openPicker(page: Page): Promise<Locator> {
  await (await need(page, "dateTrigger")).click();
  const dialog = page.getByRole("dialog").filter({ visible: true }).first();
  await dialog.waitFor({ timeout: 3000 }).catch(() => {
    throw new Unavailable("the date control opened no dialog");
  });
  return dialog;
}

/** Presses a zoom button until it is disabled, or `limit` times when it never is. */
export async function zoomToEnd(page: Page, name: "zoomIn" | "zoomOut", limit = 15) {
  const button = await need(page, name);
  for (let i = 0; i < limit && (await button.isEnabled()) && (await button.getAttribute("aria-disabled")) !== "true"; i++) {
    await button.click();
  }
}

export async function recordShifts(context: BrowserContext) {
  await context.addInitScript(() => {
    const shifts: unknown[] = [];
    Object.assign(window, { __uxShifts: shifts });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { startTime: number; value: number; hadRecentInput: boolean }[]) {
        shifts.push({ startTime: e.startTime, value: e.value, hadRecentInput: e.hadRecentInput });
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

export const shifts = (page: Page) => page.evaluate(() => (window as unknown as { __uxShifts: LayoutShift[] }).__uxShifts);

/** Interactive elements smaller than 24x24 CSS px (WCAG 2.5.8), leaving out hidden ones and links inside a sentence. */
export const smallTargets = (page: Page) =>
  page.evaluate(() => {
    const selector = "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=radio], [role=checkbox], [role=switch], [role=option], [role=gridcell], [role=menuitem], [tabindex]:not([tabindex='-1'])";
    return [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => {
      const { width, height } = el.getBoundingClientRect();
      if (width <= 1 || height <= 1 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      const inSentence = el.tagName === "A" && getComputedStyle(el).display === "inline" && (el.parentElement?.textContent?.trim().length ?? 0) > (el.textContent?.trim().length ?? 0);
      return !inSentence && (width < 24 || height < 24);
    }).length;
  });

/** Distinct font sizes and text colors of visible text, and distinct background colors of visible boxes. */
export const styleCounts = (page: Page) =>
  page.evaluate(() => {
    const fontSizes = new Set<string>();
    const textColors = new Set<string>();
    const backgroundColors = new Set<string>();
    for (const el of document.querySelectorAll<HTMLElement>("body, body *")) {
      const { width, height } = el.getBoundingClientRect();
      if (width <= 1 || height <= 1 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const style = getComputedStyle(el);
      if (style.backgroundColor !== "rgba(0, 0, 0, 0)") backgroundColors.add(style.backgroundColor);
      if ([...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) {
        fontSizes.add(style.fontSize);
        textColors.add(style.color);
      }
    }
    return { fontSizes: fontSizes.size, textColors: textColors.size, backgroundColors: backgroundColors.size };
  });

/** The grid's box and the toolbar's, if it is marked. */
export async function layoutBoxes(page: Page): Promise<{ boxes: Box[]; toolbar: boolean }> {
  const box = async (selector: string) => {
    const found = page.locator(selector).filter({ visible: true }).first();
    return (await found.count()) ? await found.boundingBox() : null;
  };
  const [grid, toolbar] = await Promise.all([box(config.marks.grid), box(config.marks.toolbar)]);
  return { boxes: [grid, toolbar].filter((b) => b !== null), toolbar: toolbar !== null };
}

/**
 * Milliseconds from the click on `trigger` to the first frame that shows a dialog, measured in the page. Functions given
 * to the page stay anonymous: tsx wraps a named one in a helper the browser does not have.
 */
export async function timeToDialog(page: Page, trigger: Locator): Promise<number> {
  await page.evaluate(() => {
    const shown = new Promise<number>((resolve) => {
      addEventListener("click", async () => {
        const start = performance.now();
        while (performance.now() - start < 3000) {
          if ([...document.querySelectorAll("[role=dialog]")].some((d) => d.getBoundingClientRect().height > 0 && d.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) {
            return resolve(performance.now() - start);
          }
          await new Promise((frame) => requestAnimationFrame(frame));
        }
        resolve(-1);
      }, { capture: true, once: true });
    });
    Object.assign(window, { __uxDialog: shown });
  });
  await trigger.click();
  const ms = await page.evaluate(() => (window as unknown as { __uxDialog: Promise<number> }).__uxDialog);
  if (ms < 0) throw new Unavailable("the date control opened no dialog");
  return ms;
}

/** Each visible entry block: what it says (its accessible name and text) and where it is drawn. */
export const drawnBlocks = (page: Page): Promise<DrawnBlock[]> =>
  page.locator(config.marks.entry).filter({ visible: true }).evaluateAll((els) =>
    els.map((el) => {
      const { top, height } = el.getBoundingClientRect();
      return { label: `${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""}`, top, height };
    }),
  );

/** Non-zero margins, paddings and gaps of visible elements, and how many of them are multiples of 4 px. `auto` is no value. */
export const spacingOnGrid = (page: Page) =>
  page.evaluate(() => {
    const properties = ["margin-top", "margin-right", "margin-bottom", "margin-left", "padding-top", "padding-right", "padding-bottom", "padding-left", "row-gap", "column-gap"];
    let total = 0;
    let onGrid = 0;
    for (const el of document.querySelectorAll<HTMLElement>("body, body *")) {
      const { width, height } = el.getBoundingClientRect();
      if (width <= 1 || height <= 1 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const styles = el.computedStyleMap();
      for (const property of properties) {
        const value = styles.get(property);
        if (!(value instanceof CSSUnitValue) || value.unit !== "px" || value.value === 0) continue;
        total += 1;
        if (Math.abs(value.value) % 4 === 0) onGrid += 1;
      }
    }
    return { onGrid, total };
  });

/** Transition and animation durations declared on visible elements under `root`, as milliseconds to element counts. */
export const motionDurations = (page: Page, root: string) =>
  page.evaluate((selector) => {
    const found: Record<string, number> = {};
    for (const el of document.querySelectorAll<HTMLElement>(`${selector}, ${selector} *`)) {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const style = getComputedStyle(el);
      const used = [
        ...(style.transitionProperty === "none" ? [] : style.transitionDuration.split(",")),
        ...(style.animationName === "none" ? [] : style.animationDuration.split(",")),
      ];
      for (const ms of new Set(used.map((d) => Math.round(parseFloat(d) * 1000)).filter((n) => n > 0))) found[ms] = (found[ms] ?? 0) + 1;
    }
    return found;
  }, root);

/**
 * Entry text the user cannot read: titles cut short (ellipsis or clipped), and text another element is drawn over.
 * Only blocks inside the grid's visible area count, and only elements that hold text themselves.
 */
export const hiddenText = (page: Page): Promise<{ texts: number; cut: number; covered: string[] }> =>
  page.evaluate(({ grid, entry }) => {
    const area = document.querySelector(grid)?.getBoundingClientRect();
    const out = { texts: 0, cut: 0, covered: [] as string[] };
    if (!area) return out;
    const bottom = Math.min(area.bottom, innerHeight);
    const right = Math.min(area.right, innerWidth);
    for (const block of document.querySelectorAll<HTMLElement>(entry)) {
      for (const el of [block, ...block.querySelectorAll<HTMLElement>("*")]) {
        const node = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
        if (!node || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const lines = [...range.getClientRects()];
        const line = lines[0];
        if (!line || line.width < 2) continue;
        // The boxes that can clip this text, from its own element up to the block.
        const holders: HTMLElement[] = [];
        for (let up: HTMLElement | null = el; up; up = up === block ? null : up.parentElement) {
          if (up.clientWidth > 0 && getComputedStyle(up).overflow !== "visible") holders.push(up);
        }
        // Text for screen readers only sits in a 1 px box.
        if (holders.some((h) => h.clientWidth <= 1 || h.clientHeight <= 1)) continue;
        const x = line.left + Math.min(line.width, holders[0]?.clientWidth ?? line.width) / 2;
        const y = line.top + line.height / 2;
        if (x < area.left || x > right || y < area.top || y > bottom) continue;
        out.texts += 1;
        const clipped = holders.some((h) => {
          const box = h.getBoundingClientRect();
          return lines.some((l) => l.right > box.right + 1 || l.bottom > box.bottom + 2);
        });
        const own = holders[0];
        const shortened = own === el && (own.scrollWidth > own.clientWidth + 1 || own.scrollHeight > own.clientHeight + 2);
        if (clipped || shortened) out.cut += 1;
        const top = document.elementFromPoint(x, y);
        // Under a sticky header or gutter is scrolled away, not covered.
        let holder: Element | null = top;
        while (holder && !holder.contains(block) && getComputedStyle(holder).position !== "sticky") holder = holder.parentElement;
        if (top && holder?.contains(block) && !block.contains(top) && !top.contains(block)) out.covered.push(node.textContent!.trim());
      }
    }
    return out;
  }, { grid: config.marks.grid, entry: config.marks.entry });
