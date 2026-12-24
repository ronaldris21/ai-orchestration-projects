// How the page captures find a control on today's pages and on redesigned ones: by role, accessible name, the browser
// specs' test IDs and the brief's data-ux marks, trying each in order.
import type { Locator, Page } from "@playwright/test";
import { Unavailable } from "./page";

/** The first of these that is visible, tried in order; null when none is. */
export async function firstVisible(...candidates: Locator[]): Promise<Locator | null> {
  for (const candidate of candidates) {
    const visible = candidate.filter({ visible: true }).first();
    if (await visible.count()) return visible;
  }
  return null;
}

export async function needOne(what: string, ...candidates: Locator[]): Promise<Locator> {
  const found = await firstVisible(...candidates);
  if (!found) throw new Unavailable(`no ${what}`);
  return found;
}

export const dialogOf = (page: Page) => page.getByRole("dialog").or(page.getByRole("alertdialog")).filter({ visible: true }).first();

const CREATE_PROJECT = /^(create|new|add)( a)? project$/i;
export const createProject = (page: Page) => needOne("Create project button", page.getByRole("button", { name: CREATE_PROJECT }), page.getByRole("link", { name: CREATE_PROJECT }));

export const searchProjects = (page: Page) => needOne("project search field", page.getByLabel("Search projects"), page.getByRole("searchbox"));

export const isSelect = (locator: Locator) => locator.evaluate((el) => el.tagName === "SELECT");
