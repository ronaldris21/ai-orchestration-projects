import { expect, type Locator, type Page } from "@playwright/test";

export const PASSWORD = "correct-horse-42";

export function uniqueEmail(label: string): string {
  return `${label}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@example.test`;
}

/**
 * `boundingBox()` answers at once, with null for an element that is in the document but not shown yet, such as a streamed
 * part of the page React has not revealed when `goto` returns. So wait until it shows.
 */
export async function shownBox(locator: Locator) {
  await expect(locator).toBeVisible();
  const found = await locator.boundingBox();
  if (!found) throw new Error(`${locator} has no box`);
  return found;
}

/**
 * Waits until the calendar's grid is at its opening position: the first entry, or an hour before now if that is earlier
 * (07:00 with nothing to show). The grid scrolls there in a layout effect and records where (`data-opened`), so from then
 * on the page is shown and hydrated: a click is heard, the grid no longer moves between two box reads, and Playwright has
 * no reason to scroll to a morning block itself.
 */
export async function calendarOpened(page: Page) {
  const grid = page.getByTestId("calendar-scroll");
  await expect(grid).toHaveAttribute("data-opened", /^\d+$/);
  await expect(grid).toHaveJSProperty("scrollTop", Number(await grid.getAttribute("data-opened")));
}

/**
 * Runs `submit`, a click that posts a server action, and returns once the server has answered. What follows then doesn't
 * time the action itself, which on a loaded machine can alone take longer than an assertion's 5 s. A click before
 * hydration posts the form as a navigation, so that counts too. A call without arguments (body `[]`) is not a submit:
 * it is a read such as the tracker's timer poll, which can be in flight when `submit` clicks and answers first.
 */
export async function submitted(page: Page, submit: () => Promise<unknown>) {
  const answer = page.waitForResponse((r) => r.request().method() === "POST" && r.request().postData() !== "[]" && ("next-action" in r.request().headers() || r.request().isNavigationRequest()));
  await submit();
  await answer;
}

/** Signs up a brand-new user with their own workspace and waits for the tracker. */
export async function signUp(page: Page, opts: { name?: string; email?: string; workspace?: string } = {}) {
  const email = opts.email ?? uniqueEmail("user");
  const name = opts.name ?? "Test User";
  const workspace = opts.workspace ?? "Test Workspace";
  await page.goto("/signup");
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByLabel("Workspace name").fill(workspace);
  await submitted(page, () => page.getByRole("button", { name: "Create account" }).click());
  await expect(page).toHaveURL(/\/tracker$/);
  return { email, name, workspace };
}

export async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await submitted(page, () => page.getByRole("button", { name: "Log in" }).click());
}

export async function logOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).or(page.getByLabel("Account menu")).first().click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}
