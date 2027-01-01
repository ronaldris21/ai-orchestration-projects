// Starts from the rows a test inserted, not from the screen: each item must be drawn or in its group, readable and clickable (README.md).
import type { Page } from "@playwright/test";

export type Item = { id: string; name: string; mayGroup?: boolean };
/** `groups` are the buttons that stand for several items, `groupPanel` what they open; `wait` is how long opening may take. */
export type Options = { items: Item[]; itemAttr: string; groups?: string; groupPanel?: string; wait?: number };

/** Runs in the page. For each item: is it drawn, and if so what is wrong with it? `click` also judges its click area. */
async function inspect({ items, attr, click }: { items: { id: string; name: string }[]; attr: string; click: boolean }) {
  type Box = { left: number; right: number; top: number; bottom: number };
  type Position = "center" | "start" | "end";
  const positions: Position[] = ["center", "start", "end"];
  const html = document.documentElement;
  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const shown = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const cut = (a: Box, b: Box) => ({ left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) });
  const names = new Map(items.map((i) => [i.id, i.name]));
  // Scrolls as a person can: the window and boxes that scroll, never an `overflow: hidden` one a script could still move.
  const reveal = async (rect: () => Box, el: Element, at: Position) => {
    const gap = (from: number, to: number, start: number, end: number) => (at === "start" ? from - start : at === "end" ? to - end : (from + to - start - end) / 2);
    for (let up = el.parentElement; up; up = up.parentElement) {
      const style = getComputedStyle(up !== html ? up : getComputedStyle(html).overflow !== "visible" ? html : document.body);
      const can = (overflow: string) => (up === html ? !/hidden|clip/.test(overflow) : /auto|scroll/.test(overflow));
      const box = up === html ? { left: 0, top: 0, right: html.clientWidth, bottom: html.clientHeight } : up.getBoundingClientRect();
      const r = rect();
      const moves = [{ left: can(style.overflowX) ? gap(r.left, r.right, box.left, box.right) : 0 }, { top: can(style.overflowY) ? gap(r.top, r.bottom, box.top, box.bottom) : 0 }];
      for (const move of moves) up.scrollBy({ ...move, behavior: "instant" }); // one axis a call: a box that snaps sideways drops a scroll on both
    }
    await frames();
  };
  // What can be seen without scrolling: the window, cut by every scrolling box around the item.
  const viewOf = (el: Element) => {
    let view: Box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    for (let up = el.parentElement; up && up !== document.body && up !== html; up = up.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(up).overflow)) view = cut(view, up.getBoundingClientRect());
    }
    return view;
  };
  const what = (x: number, y: number) => {
    const top = document.elementFromPoint(x, y);
    const other = top?.closest(`[${attr}]`)?.getAttribute(attr);
    return (other ? names.get(other) ?? other : top?.closest("[data-testid]")?.getAttribute("data-testid")) ?? top?.tagName.toLowerCase() ?? "nothing";
  };
  // The boxes that cut a line of `holder`: inside the item every one that isn't `visible`, outside it those that can't scroll.
  const clipOf = (holder: Element, el: Element) => {
    const clip: Box = { left: -1e9, right: 1e9, top: -1e9, bottom: 1e9 };
    let forScreenReaders = false; // only a box inside the item that is itself 1 px or less says so
    for (let up: Element | null = holder; up && up !== document.body && up !== html; up = up.parentElement) {
      const style = getComputedStyle(up);
      const cuts = (overflow: string) => overflow !== "visible" && (el.contains(up) || !/auto|scroll/.test(overflow));
      const box = up.getBoundingClientRect();
      forScreenReaders ||= el.contains(up) && style.overflow !== "visible" && Math.min(box.width, box.height) <= 1;
      if (cuts(style.overflowX)) Object.assign(clip, { left: Math.max(clip.left, box.left), right: Math.min(clip.right, box.right) });
      if (cuts(style.overflowY)) Object.assign(clip, { top: Math.max(clip.top, box.top), bottom: Math.min(clip.bottom, box.bottom) });
    }
    // Only the block that holds the line draws an ellipsis for it (not a flex box), and only where nothing else cuts that block.
    let block = holder;
    while (/^(inline|contents)$/.test(getComputedStyle(block).display)) block = block.parentElement!;
    const style = getComputedStyle(block);
    const edge = block.getBoundingClientRect();
    const ellipsis = style.textOverflow.includes("ellipsis") && style.overflowX !== "visible" && !/flex|grid/.test(style.display) && edge.left >= clip.left - 1 && edge.right <= clip.right + 1;
    return { clip, ellipsis, forScreenReaders };
  };
  // The item's text, with the value of a field counted as one line.
  const textsOf = (el: Element) => {
    const texts: { text: string; holder: Element; lines: () => DOMRect[] }[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(node);
      texts.push({ text: node.textContent!.trim(), holder: node.parentElement!, lines: () => [...range.getClientRects()] });
    }
    for (const field of [el, ...el.querySelectorAll("*")]) {
      if ((field instanceof HTMLInputElement && !/^(checkbox|radio|range|color)$/.test(field.type)) || field instanceof HTMLTextAreaElement) texts.push({ text: field.value.trim(), holder: field, lines: () => [field.getBoundingClientRect()] });
    }
    return texts.filter((t) => t.text && shown(t.holder));
  };
  const judge = async (el: Element) => {
    // A group row is judged by the element holding its name: a hit on the link or button stretched over it is still the row.
    const own = (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y);
      return el.contains(hit) || (!click && !!hit?.matches("a[href],button,label,[role=button],[role=link],[role=menuitem],[role=option]") && hit.contains(el));
    };
    // A sticky header or a floating button may cover one position. Only a problem in every position counts.
    const reached: number[] = [];
    for (const at of positions) {
      await reveal(() => el.getBoundingClientRect(), el, at);
      if (!click) break;
      const seen = cut(el.getBoundingClientRect(), viewOf(el));
      const steps = [0.1, 0.3, 0.5, 0.7, 0.9];
      reached.push(steps.flatMap((fx) => steps.filter((fy) => own(seen.left + (seen.right - seen.left) * fx, seen.top + (seen.bottom - seen.top) * fy))).length);
      if (reached.at(-1)! >= 13) break;
    }
    const problems = new Set<string>();
    let first = true;
    for (const { text, holder, lines } of textsOf(el)) {
      for (let n = 0, count = lines().length; n < count; n++) {
        if (lines()[n]!.width < 2) continue;
        const read = new Set<number>(); // the points of this line that showed it in some position
        let [sliced, cover] = ["", ""];
        let [passed, screenReaderOnly, showed, larger] = [false, false, false, false];
        // As it lies now, then scrolled to the line itself: an item can be larger than the box it scrolls in.
        for (const at of [undefined, ...positions]) {
          if (at) await reveal(() => lines()[n]!, el, at);
          const { clip, ellipsis, forScreenReaders } = clipOf(holder, el);
          screenReaderOnly = forScreenReaders;
          if (screenReaderOnly) break;
          const line = lines()[n]!;
          // The letters fill about the middle 70% of a line.
          const top = line.top + line.height * 0.15;
          const bottom = line.bottom - line.height * 0.15;
          const nowhere = clip.right - clip.left <= 1 || clip.bottom - clip.top <= 1; // its boxes don't meet in this position
          if (nowhere || top >= clip.bottom || bottom <= clip.top || line.left >= clip.right - 1 || line.right <= clip.left + 1) continue; // none of it shows
          showed = true;
          const long = holder.matches("input,textarea") && holder.scrollWidth > holder.clientWidth + 1; // a field's line is its box, not its value
          if (bottom > clip.bottom + 1 || top < clip.top - 1 || (!ellipsis && (long || line.right > clip.right + 1 || line.left < clip.left - 1))) {
            sliced = `text cut by its box: "${text}"`;
            continue;
          }
          const view = viewOf(el);
          const { left, right } = cut(line, clip);
          larger ||= right - left > view.right - view.left || bottom - top > view.bottom - view.top; // read in parts
          const points = [0.15, 0.5, 0.85].flatMap((f) => [top + 1, (top + bottom) / 2, bottom - 1].map((y) => [left + (right - left) * f, y] as const));
          let here = 0;
          points.forEach(([x, y], i) => {
            if (x < view.left || x >= view.right || y < view.top || y >= view.bottom) return;
            if (!own(x, y)) cover ||= what(x, y);
            else {
              here++;
              read.add(i);
            }
          });
          passed = here === points.length || (larger && read.size === points.length);
          if (passed) break;
        }
        if (screenReaderOnly) continue;
        // Text that shows nowhere isn't sliced, but the first line is the name.
        if (!passed && (showed || first)) problems.add(!showed ? "name hidden" : sliced || (cover ? `text covered: "${text}" by "${cover}"` : `text never in view: "${text}"`));
        first = false;
      }
    }
    if (first) problems.add("name hidden");
    if (click && reached.every((hits) => hits < 13)) problems.add(`only ${Math.max(...reached) * 4}% clickable`);
    return [...problems].join("; ");
  };
  const found: { id: string; drawn: boolean; problem: string }[] = [];
  for (const { id } of items) {
    const elements = [...document.querySelectorAll(`[${attr}="${CSS.escape(id)}"]`)].filter((e) => {
      const box = e.getBoundingClientRect();
      return shown(e) && box.width > 1 && box.height > 1;
    });
    const problems: string[] = [];
    for (const el of elements) problems.push(await judge(el));
    found.push({ id, drawn: elements.length > 0, problem: [...new Set(problems.filter(Boolean))].join("; ") });
  }
  return found;
}

/**
 * Waits for the finite animations of the open `root`: a dialog that is still fading in shows nothing yet. One whose fade
 * hasn't started has no animation to wait for, so a `root` nobody can see is looked at again, for 2 s at most.
 */
const settled = (page: Page, root: string) => page.locator(root).filter({ visible: true }).evaluateAll(async (roots) => {
  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const end = performance.now() + 2000;
  do {
    await frames();
    await Promise.all(document.getAnimations().filter((a) => {
      const target = (a.effect as KeyframeEffect | null)?.target;
      return target && a.effect!.getComputedTiming().endTime !== Infinity && roots.some((r) => r.contains(target) || target.contains(r));
    }).map((a) => a.finished.catch(() => {})));
  } while (performance.now() < end && roots.some((r) => r.isConnected && !r.checkVisibility({ opacityProperty: true })));
  await frames();
});

/** The text of each visible element (a field's value) under `root`. `fit`: not one cut short. `mark`: the innermost for each text carries it there. */
export async function wholeNames(page: Page, root: string, fit: boolean, mark = "") {
  await settled(page, root);
  return page.locator(root).filter({ visible: true }).evaluateAll((roots, { fit, mark }) => {
    const shown = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 1;
    // A row is cut short when it, anything shown inside it, or the block that holds its line holds more than its width.
    const block = (e: Element): Element => (/^(inline|contents)$/.test(getComputedStyle(e).display) ? block(e.parentElement!) : e);
    const cut = (e: Element) => [block(e), e, ...e.querySelectorAll("*")].some((part) => shown(part) && part.scrollWidth > part.clientWidth + 1);
    const text = (e: Element) => (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? e.value : e.textContent ?? "").replace(/\s+/g, " ").trim();
    if (mark) document.querySelectorAll(`[${mark}]`).forEach((e) => e.removeAttribute(mark));
    return roots.flatMap((r) => [...r.querySelectorAll("*")])
      .filter((e) => shown(e) && !(fit && cut(e)))
      .map((e) => {
        const name = text(e);
        // The innermost element with this text holds the name: a wrapper around it may hold what covers it.
        if (mark && name && ![...e.children].some((child) => text(child) === name)) e.setAttribute(mark, name);
        return name;
      });
  }, { fit, mark });
}

const ROW = "data-ui-check-row";
/** Opens each group, checks its panel and returns the names the panels show, in full and at all. */
async function openGroups(page: Page, scene: string, { groups, groupPanel, wait = 5000 }: Options, names: string[], problems: string[]) {
  const whole = new Set<string>();
  const any = new Set<string>();
  const unreadable = new Map<string, string>();
  if (!groups) return { whole, any, unreadable };
  if (!groupPanel) throw new Error(`${scene}: groups without groupPanel, so what they open can't be read`);
  const buttons = page.locator(groups).filter({ visible: true });
  const panel = page.locator(groupPanel).filter({ visible: true }).first();
  for (let i = 0, count = await buttons.count(); i < count; i++) {
    const label = `${scene}: group "${(await buttons.nth(i).innerText()).split("\n")[0]}"`;
    // A person must be able to scroll to the button: Playwright's click would scroll even a box that hides its overflow.
    await buttons.nth(i).evaluate((button) => button.setAttribute("data-ui-check-group", ""));
    const [button] = await page.evaluate(inspect, { items: [{ id: "", name: "" }], attr: "data-ui-check-group", click: true });
    await buttons.nth(i).evaluate((button) => button.removeAttribute("data-ui-check-group"));
    try {
      if (button!.problem.includes("only 0% clickable")) throw new Error("out of reach");
      await buttons.nth(i).click({ timeout: wait });
      await panel.waitFor({ timeout: wait });
    } catch {
      problems.push(`${label}: can't be clicked, or opens nothing`);
      continue;
    }
    problems.push(...(await checkContained(page, label, groupPanel)));
    for (const name of await wholeNames(page, groupPanel, false)) any.add(name);
    const fitting = new Set(await wholeNames(page, groupPanel, true, ROW));
    const rows = names.filter((name) => fitting.has(name)).map((name) => ({ id: name, name }));
    for (const { id, drawn, problem } of await page.evaluate(inspect, { items: rows, attr: ROW, click: false })) {
      if (problem) unreadable.set(id, problem);
      else if (drawn) whole.add(id);
    }
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden", timeout: wait });
  }
  return { whole, any, unreadable };
}

/** Every problem with the scene's items; [] means they all passed. Throws when there is nothing to check. */
export async function checkItems(page: Page, scene: string, options: Options): Promise<string[]> {
  if (!options.items.length) throw new Error(`${scene}: nothing to check, the scene lists no items`);
  const found = await page.evaluate(inspect, { items: options.items, attr: options.itemAttr, click: true });
  const byId = new Map(options.items.map((item) => [item.id, item]));
  const problems = found.flatMap(({ id, problem }) => (problem ? [`${scene}: ${byId.get(id)!.name}: ${problem}`] : []));
  const missing = found.filter((f) => !f.drawn).map((f) => byId.get(f.id)!);
  const listed = await openGroups(page, scene, options, missing.map((item) => item.name), problems);
  for (const item of missing) {
    if (!listed.any.has(item.name)) problems.push(`${scene}: ${item.name}: not drawn and in no group`);
    else if (!item.mayGroup) problems.push(`${scene}: ${item.name}: only inside a group, but it may not be grouped`);
    else if (!listed.whole.has(item.name)) {
      const why = listed.unreadable.get(item.name);
      problems.push(`${scene}: ${item.name}: only inside a group, and ${why ? `in it: ${why}` : "the group cuts its name short"}`);
    }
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
