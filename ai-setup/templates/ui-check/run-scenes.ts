// Opens each scene, checks its items, then every dialog it lists; and proves on the real screen that the check still looks.
import type { Page } from "@playwright/test";
import { checkContained, checkItems, type Item, type Options, wholeNames } from "./ui-check";

export type Dialog = { name: string; root: string; open(page: Page): Promise<void> };
export type Scene = { name: string; path: string; items: Item[]; dialogs: Dialog[] };
type SceneOptions = Omit<Options, "items">;

async function visit(page: Page, scene: Scene) {
  await page.goto(scene.path);
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => void (await document.fonts.ready));
  const size = page.viewportSize();
  return `${scene.name} @ ${size?.width}x${size?.height}`;
}

/** The dialog behind the shortest item drawn on its own: the first of `shortestFirst` that is on screen. */
export function shortestItemDialog(root: string, itemAttr: string, shortestFirst: Item[], wait = 5000): Dialog {
  return {
    name: "item dialog",
    root,
    async open(page) {
      for (const item of shortestFirst) {
        const drawn = page.locator(`[${itemAttr}="${item.id}"]`).filter({ visible: true }).first();
        if (!(await drawn.count())) continue;
        await drawn.click({ timeout: wait });
        await page.locator(root).filter({ visible: true }).first().waitFor({ timeout: wait }).catch(() => {
          throw new Error(`clicking "${item.name}" opened nothing`);
        });
        if (!(await wholeNames(page, root, false)).includes(item.name)) throw new Error(`clicking "${item.name}" opened something else`);
        return;
      }
      throw new Error("no item is drawn on its own, so there is nothing to click");
    },
  };
}

export async function runScene(page: Page, scene: Scene, options: SceneOptions): Promise<string[]> {
  const label = await visit(page, scene);
  const problems = await checkItems(page, label, { ...options, items: scene.items });
  const wait = options.wait ?? 5000;
  for (const dialog of scene.dialogs) {
    const root = page.locator(dialog.root).filter({ visible: true }).first();
    try {
      await dialog.open(page);
      await root.waitFor({ timeout: wait });
    } catch (error) {
      problems.push(`${label}: ${dialog.name}: ${(error as Error).message.split("\n")[0]}`);
      await page.keyboard.press("Escape");
      continue;
    }
    problems.push(...(await checkContained(page, `${label}: ${dialog.name}`, dialog.root)));
    await page.keyboard.press("Escape");
    await root.waitFor({ state: "hidden", timeout: wait });
  }
  return problems;
}

/** Puts a box over the scene's first item and returns what is then reported: it must be that item and no other. */
export async function runPlanted(page: Page, scene: Scene, options: SceneOptions): Promise<string[]> {
  const label = await visit(page, scene);
  const [victim] = scene.items;
  const covered = await page.evaluate(({ attr, id }) => {
    const elements = [...document.querySelectorAll<HTMLElement>(`[${attr}="${CSS.escape(id)}"]`)].filter((e) => e.offsetParent);
    for (const e of elements) {
      const box = document.createElement("div");
      // Set through the style object, which a strict Content-Security-Policy allows.
      Object.assign(box.style, { position: "absolute", left: `${e.offsetLeft}px`, top: `${e.offsetTop}px`, width: `${e.offsetWidth}px`, height: `${e.offsetHeight}px`, zIndex: "2147483647", background: "red" });
      e.offsetParent!.append(box);
    }
    return elements.length;
  }, { attr: options.itemAttr, id: victim?.id ?? "" });
  if (!covered) throw new Error(`${label}: "${victim?.name}" is not drawn, so nothing could be covered`);
  return checkItems(page, label, { ...options, items: scene.items });
}
