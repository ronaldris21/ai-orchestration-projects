import { expect, type Locator, type Page, type Request } from "@playwright/test";
import type postgres from "postgres";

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
 * Waits until the calendar's grid is at its opening position. TimeGrid puts it there in a layout effect and then marks
 * the scroller ready, so from then on the page is shown and hydrated: a click is heard, and the grid no longer moves
 * between two box reads.
 */
export async function calendarOpened(page: Page) {
  await expect(page.getByTestId("calendar-scroll")).toHaveAttribute("data-ready", "");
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

/** Where every Stop goes, whichever page it is pressed on (CLK-354): a pattern for `page.route`. */
export const STOP_ROUTE = "**/tracker/stop";

/** A Stop of the timer `id`. */
export const isStopOf = (r: Request, id: string) =>
  r.method() === "POST" && new URL(r.url()).pathname === "/tracker/stop" && (r.postDataJSON() as { id?: string }).id === id;

export const stopCookies = async (page: Page) => (await page.context().cookies()).filter((c) => c.name === "hourglass-stopping");

/** Focus makes the page read the timer, as coming back to the tab does. */
export const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

export const dbClock = async (db: postgres.Sql) => (await db<{ now: Date }[]>`select clock_timestamp() as now`)[0]!.now.getTime();

/** Returns once the database's clock is `ms` past `from`, so that what arrives now arrives that much after it. */
export const serverTimePasses = (db: postgres.Sql, from: number, ms: number) => expect.poll(async () => (await dbClock(db)) - from, { timeout: ms * 3 }).toBeGreaterThan(ms);

/** Watches for `selector` from now on. The answer says whether it showed, however briefly. */
export async function watchFor(page: Page, selector: string) {
  await page.evaluate((shown) => {
    new MutationObserver(() => {
      if (document.querySelector(shown)) Object.assign(window, { wasShown: true });
    }).observe(document.body, { subtree: true, childList: true });
  }, selector);
  return () => page.evaluate(() => "wasShown" in window);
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

/** The one date control, of the page on screen. */
export const dateField = (page: Page) => page.getByTestId("date-trigger");

const chooseDates = (page: Page) => page.getByRole("dialog", { name: "Choose dates" });

/** Opens the date control and takes a preset, such as "Last week". */
export async function pickPreset(page: Page, preset: string) {
  await dateField(page).click();
  await chooseDates(page).getByRole("button", { name: preset, exact: true }).click();
}

/** Opens the date control and picks a first and a last day, paging the months to reach them. */
export async function pickRange(page: Page, from: string, to: string) {
  await dateField(page).click();
  const dialog = chooseDates(page);
  for (const date of [from, to]) {
    const day = dialog.locator(`[data-date="${date}"]`);
    for (let months = 0; months < 120 && !(await day.isVisible()); months++) {
      const shown = await dialog.locator("[data-date]").first().getAttribute("data-date");
      await dialog.getByRole("button", { name: date < shown! ? "Show earlier month" : "Show later month" }).click();
    }
    await day.click();
  }
  await expect(dialog).toBeHidden();
}

/** Opens the date control and types the dates into its fields, by label, then Enter. */
export async function typeDates(page: Page, dates: Record<string, string>) {
  await dateField(page).click();
  const dialog = chooseDates(page);
  for (const [label, date] of Object.entries(dates)) await dialog.getByLabel(label, { exact: true }).fill(date);
  await dialog.getByLabel(Object.keys(dates).at(-1)!, { exact: true }).press("Enter");
}

/** A report's export button, whatever it counts. */
export const exportButton = (page: Page) => page.getByRole("link", { name: /^Export (all )?[\d,]+ (entry|entries|groups?)$/ });

/** Holds every non-prefetch RSC request for a path that `matches` until the returned release is called. */
export async function holdRsc(page: Page, matches: (pathname: string) => boolean) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => matches(url.pathname),
    async (route) => {
      const headers = route.request().headers();
      if (headers["rsc"] !== "1" || headers["next-router-prefetch"]) return route.continue();
      await gate;
      await route.continue().catch(() => {});
    },
  );
  return release;
}
