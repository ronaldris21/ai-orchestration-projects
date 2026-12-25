// Uses the screen as a keyboard user does: focus stays where a person can see it, and Escape drops no typed text (README.md).
import type { Dialog, Locator, Page, Request } from "@playwright/test";

/** Use `control` by keyboard (`key`: Enter, or Space on a checkbox). `before` reaches it; `settled` waits for the app. */
export type KeyboardFlow = { name: string; control: string; key?: string; wait?: number; before?(page: Page): Promise<void>; settled?(page: Page): Promise<void> };
/** `open` opens a dialog that holds a draft, `field` is the part of it that `text` is typed into. */
export type DraftFlow = { name: string; open: string; field: string; text: string; dialog?: string; wait?: number; before?(page: Page): Promise<void> };
export type Flow = (KeyboardFlow | DraftFlow) & { path: string };

const DIALOG = '[role="dialog"],[role="alertdialog"],dialog[open]';
const QUIET = 500;
const GRACE = 1000;

/** Follows the page from now on. `settled` returns once no request is open and nothing changes or moves for a while. */
function watch(page: Page) {
  const open = new Set<Request>();
  const start = (request: Request) => void open.add(request);
  let ended = 0; // when the last request was over: what it brings may not be drawn yet, so the quiet starts there
  const end = (request: Request) => void (open.delete(request), (ended = Date.now()));
  page.on("request", start).on("requestfinished", end).on("requestfailed", end);
  return {
    async settled(limit: number) {
      const until = Date.now() + limit;
      do {
        await page.evaluate(({ quiet, left }) => new Promise<void>((done) => {
          const moving = () => document.getAnimations().some((a) => a.playState === "running" && a.effect!.getComputedTiming().endTime !== Infinity);
          let timer = 0;
          const finish = () => { observer.disconnect(); clearTimeout(timer); done(); };
          const restart = () => { clearTimeout(timer); timer = window.setTimeout(() => (moving() ? restart() : finish()), quiet); };
          const observer = new MutationObserver(restart);
          observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
          window.setTimeout(finish, left);
          restart();
        }), { quiet: QUIET, left: Math.max(QUIET, until - Date.now()) }).catch(() => page.waitForLoadState()); // the page navigated
      } while ((open.size || Date.now() - ended < QUIET) && Date.now() < until);
    },
    stop: () => void page.off("request", start).off("requestfinished", end).off("requestfailed", end),
  };
}

/** Runs in the page. "" when a person can see `given` (or what has focus), else where it is. */
function where(given: Element | null) {
  let el = given ?? document.activeElement;
  while (!given && el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  if (!el || el === document.body || el === document.documentElement) return "on the page body";
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  const field = el.matches("input,select,textarea");
  const up = (e: Element) => e.parentElement ?? (e.getRootNode() as Partial<ShadowRoot>).host ?? null;
  const faded = (e: Element | null): boolean => !!e && (getComputedStyle(e).opacity === "0" || faded(up(e)));
  // The element, what it holds or its label may be what a person sees. A transparent field may lie over its own look.
  const boxes = [el, ...el.querySelectorAll("*"), ...((el as HTMLInputElement).labels ?? [])]
    .filter((part) => part.checkVisibility({ visibilityProperty: true }) && !faded(part === el && field ? up(part) : part))
    .map((part) => part.getBoundingClientRect())
    .filter((box) => box.width > 1 && box.height > 1);
  const name = el.getAttribute("aria-label") || (el as HTMLInputElement).labels?.[0]?.textContent?.trim() || el.textContent?.trim().slice(0, 40) || el.id;
  const what = `on <${el.tagName.toLowerCase()}> "${name}"`;
  if (!boxes.length) return `${what}, which can't be seen`;
  return boxes.some((box) => box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight) ? "" : `${what}, which is outside the page`;
}

/** Where focus is lost, or "". A lost focus gets a moment more, to come back and stay for a few frames. */
async function lostFocus(page: Page) {
  const until = Date.now() + GRACE;
  let lost = "";
  for (let held = 0; held < 3 && (!lost || Date.now() < until); held = lost ? 0 : held + 1) {
    await page.evaluate(() => new Promise((frame) => requestAnimationFrame(frame)));
    lost = await page.evaluate(where, null);
  }
  return lost;
}

/** The first visible match, or nothing once `wait` is over. */
async function shown(matches: Locator, wait: number) {
  const one = matches.filter({ visible: true }).first();
  return one.waitFor({ timeout: wait }).then(() => one, () => undefined);
}

export async function keyboardFlow(page: Page, flow: KeyboardFlow): Promise<string[]> {
  const { name, control, wait = 5000 } = flow;
  await flow.before?.(page);
  const target = await shown(page.locator(control), wait);
  if (!target) return [`${name}: nothing to check, no visible control matches ${control}`];
  const { label, toggle } = await target.evaluate((el) => ({
    label: el.getAttribute("aria-label") || (el as HTMLInputElement).labels?.[0]?.textContent?.trim() || el.textContent?.trim().slice(0, 40) || el.id,
    toggle: el.matches("input[type=checkbox],input[type=radio]"),
  }));
  await target.focus();
  if (!(await target.evaluate((el) => el.matches(":focus")))) return [`${name}: "${label}" can't take keyboard focus`];
  const key = flow.key ?? (toggle ? "Space" : "Enter");
  const activity = watch(page);
  try {
    await page.evaluate(() => void Object.assign(window, { uiFlowsSamePage: true }));
    await page.keyboard.press(key);
    await flow.settled?.(page);
    await activity.settled(wait);
    const after = `${name}: after ${key} on "${label}",`;
    if (!(await page.evaluate(() => "uiFlowsSamePage" in window))) return [`${after} the page loaded anew, so focus starts over at the top`];
    const lost = await lostFocus(page);
    return lost ? [`${after} focus is ${lost}`] : [];
  } finally {
    activity.stop();
  }
}

export async function draftFlow(page: Page, flow: DraftFlow): Promise<string[]> {
  const { name, open, field, text, dialog = DIALOG, wait = 5000 } = flow;
  const nothing = (why: string) => [`${name}: nothing to check, ${why}`];
  await flow.before?.(page);
  const opener = await shown(page.locator(open), wait);
  if (!opener) return nothing(`no visible control matches ${open}`);
  const dialogs = page.locator(dialog).filter({ visible: true });
  const before = await dialogs.count();
  let asked = false; // the browser's own confirm(): answered "no", as Escape would
  const answer = (question: Dialog) => { asked = true; void question.dismiss(); };
  // What the dialog loads or reformats by itself must not read as text that Escape changed, so each step settles.
  const activity = watch(page);
  try {
    await opener.click();
    if (!(await dialogs.nth(before).waitFor({ timeout: wait }).then(() => true, () => false))) return nothing(`${open} opens no dialog`);
    const input = await shown(dialogs.locator(field), wait);
    if (!input) return nothing(`no field in the dialog matches ${field}`);
    await activity.settled(wait);
    const value = () => input.inputValue({ timeout: wait }).catch(() => input.innerText({ timeout: wait }));
    const refused = () => nothing(`${field} doesn't take the text "${text}"`);
    const prefilled = await value();
    try {
      if (await input.evaluate((el) => el.matches("select"))) await input.selectOption({ label: text }, { timeout: wait });
      else await input.fill(text, { timeout: wait });
      await input.focus();
    } catch {
      return refused();
    }
    await activity.settled(wait);
    const typed = await value();
    if (!typed || typed === prefilled) return refused();

    page.on("dialog", answer);
    const escape = async () => {
      await page.keyboard.press("Escape");
      await activity.settled(wait);
      const here = (await input.isVisible()) && !(await input.evaluate(where));
      return { here, kept: here && (await value()) === typed, count: await dialogs.count() };
    };
    const fail = (problem: string) => [`${name}: ${problem}`];
    // Twice: the first Escape may only close a list of suggestions, or be ignored.
    for (const press of ["Escape", "a second Escape"]) {
      const count = await dialogs.count();
      const now = await escape();
      if (asked) return now.kept ? [] : fail(`Escape asked a question, and then dropped the text typed in ${field}`);
      // A question: one more dialog, or the field made way for something in a dialog that stayed.
      const more = now.count > count;
      if (more || (!now.here && now.count && now.count >= count)) {
        const later = await escape();
        const stuck = later.kept ? more && later.count > count : !later.here && later.count > 0;
        if (stuck) return fail("Escape asked a question, and a second Escape doesn't close it");
        return later.kept ? [] : fail(`Escape asked a question, and a second Escape dropped the text typed in ${field}`);
      }
      if (!now.kept) return fail(`${press} dropped the text typed in ${field} without asking`);
    }
    return [];
  } finally {
    activity.stop();
    page.off("dialog", answer);
  }
}

/** Opens each flow's page and runs it; [] means they all passed. Throws when there is nothing to check. */
export async function runFlows(page: Page, flows: Flow[]): Promise<string[]> {
  if (!flows.length) throw new Error("nothing to check, no flows are listed");
  const problems: string[] = [];
  for (const flow of flows) {
    try {
      await page.goto(flow.path);
      await page.waitForLoadState("networkidle");
      problems.push(...(await ("field" in flow ? draftFlow(page, flow) : keyboardFlow(page, flow))));
    } catch (error) {
      problems.push(`${flow.name}: ${(error as Error).message.split("\n")[0]}`);
    }
  }
  return problems;
}
