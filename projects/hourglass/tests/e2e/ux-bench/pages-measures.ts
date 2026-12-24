// What is read from a Projects, Team or Reports page. The context that runs these defines `__name`, which tsx needs for them.
import type { Page } from "@playwright/test";
import { dataShare, type Box, type ItemCheck, type Layout } from "../../../scripts/lib/ux-bench-pages";
import { settle } from "./page";

export type Expected = { id: string; label: string; row: "project-row" | "member-row" | "invite-row" | "detailed-row" };

/** Where the data, its header, its first row and the total start, how much of the screen is data, and what sticks out. */
export async function layout(page: Page): Promise<Layout> {
  const found = await page.evaluate(() => {
    const visible = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 1 && el.getBoundingClientRect().height > 1;
    const all = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].filter(visible);
    const firstOf = (root: ParentNode, selectors: string[]) => selectors.map((s) => all(root, s)).find((els) => els.length) ?? [];
    const top = (el: Element | undefined) => (el ? Math.round(el.getBoundingClientRect().top) : null);

    const data = firstOf(document, ['[data-ux="data"]', '[data-testid="summary-table"], [data-testid="detailed-table"], [data-testid="weekly-grid"]', '[data-testid="project-row"], [data-testid="member-row"]', "main table, main ul, main ol"]);
    // A list found by its rows is the box around them.
    const boxes = data[0]?.matches('[data-testid$="-row"]') ? [data[0].closest("table, ul, ol") ?? data[0]] : data;
    const root = boxes[0];
    const header = root ? firstOf(root, ["thead", '[role="columnheader"]'])[0] : undefined;
    const row = root ? firstOf(root, ["[data-item-id]", '[data-testid="project-row"], [data-testid="member-row"], [data-testid="detailed-row"], [data-testid="summary-group-row"], [data-testid="weekly-row"]', "tbody tr", "li"])[0] : undefined;
    const total = firstOf(document, ['[data-ux="total"]', '[data-testid="summary-total"], [data-testid="weekly-total"]'])[0];

    const name = (el: Element) => {
      const tag = el.getAttribute("data-testid") ?? el.getAttribute("data-ux") ?? el.getAttribute("aria-label") ?? el.getAttribute("data-slot") ?? el.tagName.toLowerCase();
      const text = el.textContent?.trim().replace(/\s+/g, " ").slice(0, 30);
      return text ? `${tag} "${text}"` : tag;
    };
    // A box that scrolls sideways does so on purpose. The page's own scrollers only scroll down.
    const sideways = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowX) && !el.matches('main, body, html, [role="dialog"]');
    const stuck: { el: Element; by: string }[] = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!visible(el) || (el instanceof SVGElement && el.ownerSVGElement) || stuck.some((s) => s.el.contains(el))) continue;
      const style = getComputedStyle(el);
      // The element's box is held by its ancestors; its own text also by the element.
      const rects: { rect: DOMRect; from: Element | null }[] = [{ rect: el.getBoundingClientRect(), from: el.parentElement }];
      if (style.textOverflow !== "ellipsis") {
        for (const node of el.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          rects.push({ rect: range.getBoundingClientRect(), from: el });
        }
      }
      for (const { rect, from } of rects) {
        let by: string | null = null;
        let held = false;
        for (let up = from; up && !held && !by; up = up.parentElement) {
          const box = up.getBoundingClientRect();
          const clips = getComputedStyle(up).overflowX !== "visible";
          if (clips && up.clientWidth <= 1 && up !== document.documentElement) held = true;
          else if (sideways(up) || getComputedStyle(up).textOverflow === "ellipsis") held = true;
          else if (clips && up !== document.documentElement && (rect.right > box.right + 1 || rect.left < box.left - 1)) by = `${Math.round(Math.max(rect.right - box.right, box.left - rect.left))}px past ${up.getAttribute("data-testid") ?? up.getAttribute("data-slot") ?? up.tagName.toLowerCase()}`;
        }
        if (!held && !by && (rect.right > innerWidth + 1 || rect.left < -1)) by = `${Math.round(Math.max(rect.right - innerWidth, -rect.left))}px past the window`;
        if (by) {
          stuck.push({ el, by });
          break;
        }
      }
    }
    return {
      boxes: boxes.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height };
      }) as Box[],
      dataTop: top(root),
      headerTop: top(header ?? root),
      firstRowTop: top(row),
      totalTop: top(total),
      totalShown: total ? total.getBoundingClientRect().bottom <= innerHeight && total.getBoundingClientRect().right <= innerWidth : null,
      stickingOut: stuck.map((s) => `${name(s.el)}: ${s.by}`),
    };
  });
  const { boxes, stickingOut, ...tops } = found;
  return { ...tops, dataSharePct: dataShare(boxes, page.viewportSize()!), stickingOut: { count: stickingOut.length, items: stickingOut.slice(0, 8) } };
}

/** For each expected item on the page as drawn now: is it there, can its name be read, can its controls be clicked? */
const checkItems = (page: Page, items: Expected[]): Promise<ItemCheck[]> =>
  page.evaluate((expected) => {
    const visible = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 1 && el.getBoundingClientRect().height > 1;
    const out: ItemCheck[] = [];
    for (const { id, label, row: testId } of expected) {
      const holds = (el: Element) => (el.textContent ?? "").includes(label) || [...el.querySelectorAll("input, textarea")].some((i) => (i as HTMLInputElement).value === label);
      const rows = [`[data-item-id="${id}"]`, `[data-testid="${testId}"]`, "main li, main tr, main [role=row], main [role=listitem], main article"]
        .map((selector, i) => [...document.querySelectorAll(selector)].filter((el) => visible(el) && (i === 0 || holds(el))));
      const row = rows.find((found) => found.length)?.[0];
      if (!row) {
        out.push({ label, found: false, cut: false, covered: false, shortened: false, blocked: [] });
        continue;
      }
      const textNode = (el: Element) => [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.includes(label));
      const el = [row, ...row.querySelectorAll("*")].find((e) => visible(e) && (textNode(e) || (e instanceof HTMLInputElement && e.value === label)));
      const check: ItemCheck = { label, found: true, cut: !el, covered: false, shortened: false, blocked: [] };
      if (el) {
        el.scrollIntoView({ block: "center", inline: "nearest" });
        const range = document.createRange();
        range.selectNodeContents(textNode(el) ?? el);
        const lines = [...range.getClientRects()];
        const line = lines[0] ?? el.getBoundingClientRect();
        let width = Math.min(line.width, innerWidth - line.left);
        let drawn = [...lines, line].map(({ left, right, top, bottom }) => ({ left, right, top, bottom }));
        for (let up: Element | null = el; up; up = up.parentElement) {
          const style = getComputedStyle(up);
          if (up === document.documentElement || (style.overflowX === "visible" && style.overflowY === "visible")) continue;
          const box = up.getBoundingClientRect();
          const past = drawn.some((l) => l.right > box.right + 1 || l.left < box.left - 1 || l.bottom > box.bottom + 2 || l.top < box.top - 2);
          if (!past) continue;
          // Cut short with an ellipsis or a line clamp is a choice the reader can see; anything else is cut off.
          if (style.textOverflow === "ellipsis" || style.getPropertyValue("-webkit-line-clamp") !== "none") {
            check.shortened = true;
            // What the ellipsis hides is not drawn, so the boxes further out are judged against what is left.
            drawn = drawn.map((l) => ({ left: Math.max(l.left, box.left), right: Math.min(l.right, box.right), top: Math.max(l.top, box.top), bottom: Math.min(l.bottom, box.bottom) }));
          } else check.cut = true;
          width = Math.min(width, box.right - line.left);
        }
        const x = line.left + width / 2;
        const y = line.top + line.height / 2;
        if (width < 2 || x < 0 || x > innerWidth || y < 0 || y > innerHeight) check.cut = true;
        else {
          const hit = document.elementFromPoint(x, y);
          check.covered = !hit || !(el.contains(hit) || hit.contains(el));
        }
      }
      const controls = "a[href], button, select, textarea, input:not([type=hidden]), [role=button], [role=combobox]";
      for (const control of [...(row.matches(controls) ? [row] : []), ...row.querySelectorAll(controls)]) {
        if (!visible(control) || (control as HTMLButtonElement).disabled) continue;
        control.scrollIntoView({ block: "center", inline: "nearest" });
        const box = control.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        if (!hit || !(control.contains(hit) || (hit.tagName === "LABEL" && hit.contains(control)))) {
          check.blocked.push(control.getAttribute("aria-label") ?? control.textContent?.trim().slice(0, 30) ?? control.tagName.toLowerCase());
        }
      }
      out.push(check);
    }
    return out;
  }, items);

const MAX_PAGES = 10;

/** Checks every expected item, following the list's pager for those the first page does not hold. */
export async function coverage(page: Page, items: Expected[]): Promise<{ checks: ItemCheck[]; pages: number }> {
  const checks = await checkItems(page, items);
  let pages = 1;
  while (pages < MAX_PAGES && checks.some((c) => !c.found)) {
    const next = page.getByRole("link", { name: /^next( page)?$/i }).or(page.getByRole("button", { name: /^next( page)?$/i })).filter({ visible: true }).first();
    if (!(await next.count()) || !(await next.isEnabled())) break;
    const before = page.url();
    const first = await page.locator('[data-item-id], [data-testid$="-row"]').first().textContent();
    await next.click();
    await page.waitForFunction(({ url, text }) => location.href !== url || document.querySelector('[data-item-id], [data-testid$="-row"]')?.textContent !== text, { url: before, text: first }, { timeout: 5000 }).catch(() => {});
    await settle(page);
    pages += 1;
    const missing = checks.flatMap((c, i) => (c.found ? [] : [i]));
    const again = await checkItems(page, missing.map((i) => items[i]!));
    missing.forEach((i, n) => (checks[i] = again[n]!));
  }
  return { checks, pages };
}
