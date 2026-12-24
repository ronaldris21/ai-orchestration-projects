// Starts from the rows a test inserted, not from what the screen shows: every item must be drawn (or listed by its group),
// readable and clickable. README.md says how a project uses it. It knows nothing about any project.
import type { Page } from "@playwright/test";

export type Item = { id: string; name: string; mayGroup?: boolean };
/** `groups` are the buttons that stand for several items, `groupPanel` what they open; `wait` is how long opening may take. */
export type Options = { items: Item[]; itemAttr: string; groups?: string; groupPanel?: string; wait?: number };

/** Runs in the page. For each item: is it drawn, and if so what is wrong with it in every scroll position? */
async function inspect({ items, attr }: { items: Item[]; attr: string }) {
  type Box = { left: number; right: number; top: number; bottom: number };
  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const shown = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const cut = (a: Box, b: Box) => ({ left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) });
  const names = new Map(items.map((i) => [i.id, i.name]));
  const judge = (el: Element) => {
    // What can be seen without scrolling: the window, cut by every scrolling box around the item.
    let view: Box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    for (let up = el.parentElement; up && up !== document.body && up !== document.documentElement; up = up.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(up).overflow)) view = cut(view, up.getBoundingClientRect());
    }
    const own = (x: number, y: number) => el.contains(document.elementFromPoint(x, y));
    const what = (x: number, y: number) => {
      const top = document.elementFromPoint(x, y);
      const other = top?.closest(`[${attr}]`)?.getAttribute(attr);
      return (other ? names.get(other) ?? other : top?.closest("[data-testid]")?.getAttribute("data-testid")) ?? top?.tagName.toLowerCase() ?? "nothing";
    };
    const problems = new Set<string>();
    let first = true;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent!.trim();
      if (!text || !shown(node.parentElement!)) continue;
      // The boxes that cut this text: inside the item every one that isn't `visible`, outside it those that can't scroll.
      const clip: Box = { left: -1e9, right: 1e9, top: -1e9, bottom: 1e9 };
      let ellipsis = false;
      for (let up = node.parentElement; up && up !== document.body && up !== document.documentElement; up = up.parentElement) {
        const style = getComputedStyle(up);
        const cuts = (overflow: string) => overflow !== "visible" && (el.contains(up) || !/auto|scroll/.test(overflow));
        const box = up.getBoundingClientRect();
        ellipsis ||= style.textOverflow === "ellipsis";
        if (cuts(style.overflowX)) Object.assign(clip, { left: Math.max(clip.left, box.left), right: Math.min(clip.right, box.right) });
        if (cuts(style.overflowY)) Object.assign(clip, { top: Math.max(clip.top, box.top), bottom: Math.min(clip.bottom, box.bottom) });
      }
      if (clip.right - clip.left <= 1 || clip.bottom - clip.top <= 1) continue; // for screen readers only
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (line.width < 2) continue;
        // The letters fill about the middle 70% of a line.
        const top = line.top + line.height * 0.15;
        const bottom = line.bottom - line.height * 0.15;
        const hidden = top >= clip.bottom || bottom <= clip.top || line.left >= clip.right - 1 || line.right <= clip.left + 1;
        if (hidden && first) problems.add("name hidden");
        first = false;
        if (hidden) continue; // none of it shows, so none of it is sliced
        if (bottom > clip.bottom + 1 || top < clip.top - 1 || (!ellipsis && (line.right > clip.right + 1 || line.left < clip.left - 1))) {
          problems.add(`text cut by its box: "${text}"`);
          continue;
        }
        const { left, right } = cut(line, clip);
        const covered = [0.15, 0.5, 0.85].flatMap((f) => [top + 1, (top + bottom) / 2, bottom - 1].map((y) => [left + (right - left) * f, y] as const))
          .find(([x, y]) => x >= view.left && x < view.right && y >= view.top && y < view.bottom && !own(x, y));
        if (covered) problems.add(`text covered: "${text}" by "${what(...covered)}"`);
      }
    }
    if (first) problems.add("name hidden");
    const seen = cut(el.getBoundingClientRect(), view);
    const steps = [0.1, 0.3, 0.5, 0.7, 0.9];
    const hits = steps.flatMap((fx) => steps.filter((fy) => own(seen.left + (seen.right - seen.left) * fx, seen.top + (seen.bottom - seen.top) * fy))).length;
    if (hits < 13) problems.add(`only ${hits * 4}% clickable`);
    return [...problems].join("; ");
  };
  const found: { item: Item; drawn: boolean; problem: string }[] = [];
  for (const item of items) {
    const elements = [...document.querySelectorAll(`[${attr}="${CSS.escape(item.id)}"]`)].filter((e) => {
      const box = e.getBoundingClientRect();
      return shown(e) && box.width > 1 && box.height > 1;
    });
    const problems = new Set<string>();
    for (const el of elements) {
      // A sticky header or a floating button may cover one position. Only a problem in all three counts.
      let worst = "";
      for (const block of ["center", "start", "end"] as const) {
        el.scrollIntoView({ block, inline: "center", behavior: "instant" });
        await frames();
        const problem = judge(el);
        worst = problem && (worst || problem);
        if (!problem) break;
      }
      if (worst) problems.add(worst);
    }
    found.push({ item, drawn: elements.length > 0, problem: [...problems].join("; ") });
  }
  return found;
}

/** Waits for the finite animations of the open `root`: a dialog that is still fading in shows nothing yet. */
const settled = (page: Page, root: string) => page.locator(root).filter({ visible: true }).evaluateAll(async (roots) => {
  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  await frames();
  await Promise.all(document.getAnimations().filter((a) => {
    const target = (a.effect as KeyframeEffect | null)?.target;
    return target && a.effect!.getComputedTiming().endTime !== Infinity && roots.some((r) => r.contains(target) || target.contains(r));
  }).map((a) => a.finished.catch(() => {})));
  await frames();
});

/** The whole text of each visible element (an input's value) under `root`. With `fit`, not one that is cut short. */
export async function wholeNames(page: Page, root: string, fit: boolean) {
  await settled(page, root);
  return page.locator(root).filter({ visible: true }).evaluateAll((roots, fit) => {
    const shown = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 1;
    // A row is cut short when it, or anything shown inside it, holds more than its width.
    const cut = (e: Element) => [e, ...e.querySelectorAll("*")].some((part) => shown(part) && part.scrollWidth > part.clientWidth + 1);
    return roots.flatMap((r) => [...r.querySelectorAll("*")])
      .filter((e) => shown(e) && !(fit && cut(e)))
      .map((e) => (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? e.value : e.textContent ?? "").replace(/\s+/g, " ").trim());
  }, fit);
}

/** Opens each group, checks its panel and returns the names the panels show, in full and at all. */
async function openGroups(page: Page, scene: string, { groups, groupPanel, wait = 5000 }: Options, problems: string[]) {
  const whole = new Set<string>();
  const any = new Set<string>();
  if (!groups) return { whole, any };
  if (!groupPanel) throw new Error(`${scene}: groups without groupPanel, so what they open can't be read`);
  const buttons = page.locator(groups).filter({ visible: true });
  const panel = page.locator(groupPanel).filter({ visible: true }).first();
  for (let i = 0, count = await buttons.count(); i < count; i++) {
    const label = `${scene}: group "${(await buttons.nth(i).innerText()).split("\n")[0]}"`;
    try {
      await buttons.nth(i).click({ timeout: wait });
      await panel.waitFor({ timeout: wait });
    } catch {
      problems.push(`${label}: can't be clicked, or opens nothing`);
      continue;
    }
    problems.push(...(await checkContained(page, label, groupPanel)));
    for (const name of await wholeNames(page, groupPanel, true)) whole.add(name);
    for (const name of await wholeNames(page, groupPanel, false)) any.add(name);
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden", timeout: wait });
  }
  return { whole, any };
}

/** Every problem with the scene's items; [] means they all passed. Throws when there is nothing to check. */
export async function checkItems(page: Page, scene: string, options: Options): Promise<string[]> {
  if (!options.items.length) throw new Error(`${scene}: nothing to check, the scene lists no items`);
  const found = await page.evaluate(inspect, { items: options.items, attr: options.itemAttr });
  const problems = found.flatMap(({ item, problem }) => (problem ? [`${scene}: ${item.name}: ${problem}`] : []));
  const listed = await openGroups(page, scene, options, problems);
  for (const { item } of found.filter((f) => !f.drawn)) {
    if (!listed.any.has(item.name)) problems.push(`${scene}: ${item.name}: not drawn and in no group`);
    else if (!item.mayGroup) problems.push(`${scene}: ${item.name}: only inside a group, but it may not be grouped`);
    else if (!listed.whole.has(item.name)) problems.push(`${scene}: ${item.name}: only inside a group, and the group cuts its name short`);
  }
  return problems;
}

/** Controls of the open dialog or popover `root` that stick out sideways. Throws when there is none to check. */
export async function checkContained(page: Page, scene: string, root: string): Promise<string[]> {
  const open = page.locator(root).filter({ visible: true });
  if (!(await open.count())) throw new Error(`${scene}: nothing to check, no open dialog or popover matches ${root}`);
  await settled(page, root);
  const { controls, out } = await open.evaluateAll((roots) => {
    const controls = roots.flatMap((r) => [...r.querySelectorAll<HTMLElement>("a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=gridcell]")]
      .filter((c) => c.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && c.getBoundingClientRect().width > 1)
      .map((c) => [r, c] as const));
    const out = controls.filter(([r, c]) => {
      let box = c.getBoundingClientRect();
      let left = 0;
      let right = innerWidth;
      for (let up = c.parentElement; up && up !== r.parentElement; up = up.parentElement) {
        const edge = up.getBoundingClientRect();
        // A box marked data-scroll-x scrolls sideways on purpose: from there on it is the box that must fit.
        if (up.hasAttribute("data-scroll-x")) [box, left, right] = [edge, 0, innerWidth];
        else if (up === r || getComputedStyle(up).overflowX !== "visible") [left, right] = [Math.max(left, edge.left), Math.min(right, edge.right)];
      }
      return box.left < left - 1 || box.right > right + 1;
    }).map(([, c]) => c.getAttribute("aria-label") ?? (c as HTMLInputElement).labels?.[0]?.textContent ?? (c.textContent?.trim() || c.tagName));
    return { controls: controls.length, out };
  });
  if (!controls) throw new Error(`${scene}: nothing to check, ${root} holds no visible control`);
  return out.map((name) => `${scene}: "${name}" sticks out of ${root}`);
}
