// The reports' date field (the same component as the calendar's): a button that opens shortcuts beside two months.
import { expect, type Page } from "@playwright/test";

export const dateField = (page: Page) => page.getByRole("button", { name: /^Date range:/ });

/** Opens the field and returns its popover. A click before hydration does nothing, so it is retried until it opens. */
async function openDates(page: Page) {
  const popover = page.getByRole("dialog", { name: "Choose dates" });
  await expect(async () => {
    await dateField(page).click();
    await expect(popover).toBeVisible({ timeout: 1000 });
  }).toPass();
  return popover;
}

export async function pickPreset(page: Page, name: string) {
  const popover = await openDates(page);
  await popover.getByRole("button", { name, exact: true }).click();
}

const MAX_MONTHS_BACK = 120;
const DAY_NAME = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Picks a free range in the past: walks back to the first day's month, then clicks the first and the last day. */
export async function pickRange(page: Page, from: string, to: string) {
  const popover = await openDates(page);
  const day = (civil: string) => popover.getByRole("button", { name: DAY_NAME.format(new Date(`${civil}T00:00:00Z`)) });
  for (let back = 0; back < MAX_MONTHS_BACK && (await day(from).count()) === 0; back++) {
    await popover.getByRole("button", { name: /previous month/i }).click();
  }
  await day(from).click();
  await day(to).click();
}
