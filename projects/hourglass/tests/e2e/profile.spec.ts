import type { Page } from "@playwright/test";
import { localDate, startOfLocalDay } from "../../src/lib/time";
import { expect, test } from "./fixtures/account";
import { submitted } from "./helpers";

/** Everything the page reports as an error from here on, a React hydration mismatch included. */
function reportedErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

test("saving a new name and time zone confirms, persists after a reload and shows in the account menu", async ({ page, account }) => {
  await page.goto("/profile");
  await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(account.email);
  await expect(page.getByLabel("Email")).toBeDisabled();

  await page.getByLabel("Name", { exact: true }).fill("  Ada Lovelace ");
  await page.getByLabel("Time zone").selectOption("Asia/Tokyo");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile saved.");
  await expect(page.getByLabel("Time zone"), "the select shows what was saved, so a second Save keeps it").toHaveValue("Asia/Tokyo");
  await expect(page.getByLabel("Account menu"), "the avatar follows the new name with no reload").toHaveText("AL");

  await page.reload();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Ada Lovelace");
  await expect(page.getByLabel("Time zone")).toHaveValue("Asia/Tokyo");

  await page.getByRole("button", { name: "Account menu" }).or(page.getByLabel("Account menu")).first().click();
  await expect(page.getByRole("menu")).toContainText("Ada Lovelace");
});

test("a blank name is rejected with an error and nothing is saved", async ({ page, db, account }) => {
  await page.goto("/profile");
  await page.getByLabel("Name", { exact: true }).fill("   ");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByTestId("form-error")).toHaveText("Enter your name (up to 80 characters).");
  await expect(page.getByRole("status")).toHaveCount(0);

  const [row] = await db<{ name: string }[]>`select name from "user" where id = ${account.userId}`;
  expect(row?.name).toBe(account.name);
});

test("a crafted /profile?password=changed link shows no password confirmation", async ({ page }) => {
  await page.goto("/profile?password=changed");
  await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
  await expect(page.getByText("Password changed.")).toHaveCount(0);
});

test("a name that starts with an emoji stays whole in the avatars and raises no React error", async ({ page, db, workspace }) => {
  const errors = reportedErrors(page);
  await db`update workspaces set name = '🇲🇽 Studio' where id = ${workspace.id}`;

  await page.goto("/profile");
  await page.getByLabel("Name", { exact: true }).fill("😀 Smith");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile saved.");

  // A hydration mismatch is reported while the client takes over the server's page, so wait for that on each load.
  for (const path of ["/tracker", "/profile", "/settings"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await expect.soft(page.getByLabel("Account menu"), path).toHaveText("😀S");
  }
  await expect.soft(page.getByText("🇲🇽S", { exact: true }), "the workspace initials on /settings").toBeVisible();
  expect(errors).toEqual([]);
});

test("a browser without Intl.Segmenter shows the server's initials and raises no React error", async ({ page, db, workspace }) => {
  const errors = reportedErrors(page);
  await page.addInitScript(() => {
    Reflect.deleteProperty(Intl, "Segmenter");
  });
  // A name a browser can't cut like the server without Intl.Segmenter: the vowel sign belongs to the first letter.
  await db`update "user" set name = 'सीमा शर्मा' where id = ${workspace.userId}`;

  const response = await page.goto("/tracker");
  const served = await page.evaluate((html) => new DOMParser().parseFromString(html, "text/html").querySelector('[aria-label="Account menu"]')?.textContent, await response!.text());
  await page.waitForLoadState("networkidle");

  expect(await page.evaluate(() => typeof Intl.Segmenter)).toBe("undefined");
  expect(served).toBe("सीश");
  await expect.soft(page.getByLabel("Account menu"), "the same initials after hydration").toHaveText("सीश");
  expect(errors).toEqual([]);
});

test.describe("a save that did not happen", () => {
  test.use({ timezoneId: "UTC" });

  const CHOSEN = { "Time zone": "Asia/Tokyo", "Week starts on": "sunday", "Date format": "YYYY-MM-DD", "Time format": "24h", "Duration format": "decimal" };

  async function choose(page: Page) {
    await page.goto("/profile");
    for (const [label, value] of Object.entries(CHOSEN)) await page.getByLabel(label).selectOption(value);
  }

  async function expectChosen(page: Page) {
    for (const [label, value] of Object.entries(CHOSEN)) await expect.soft(page.getByLabel(label), label).toHaveValue(value);
  }

  test("a refused save says why and keeps every choice, which the next save stores (CLK-307)", async ({ page }) => {
    await choose(page);
    const name = page.getByLabel("Name", { exact: true });
    await name.fill("   ");
    // Twice: a second refusal of the same choices must not put the saved ones back either.
    for (const attempt of [1, 2]) {
      await submitted(page, () => page.getByRole("button", { name: "Save changes" }).click());
      await expect(page.getByTestId("form-error"), `attempt ${attempt}`).toHaveText("Enter your name (up to 80 characters).");
      await expectChosen(page);
      await expect(name).toHaveValue("   ");
    }

    await name.fill("  Ada Lovelace ");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status")).toHaveText("Profile saved.");
    await expect(name, "the field shows the name as it was saved").toHaveValue("Ada Lovelace");
    await page.reload();
    await expectChosen(page);
  });

  test("a save that gets no answer says so and keeps every choice (CLK-307)", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await choose(page);
    await page.getByLabel("Name", { exact: true }).fill("Ada Lovelace");

    await page.context().setOffline(true);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByTestId("form-error")).toHaveText("Couldn't save your profile: no answer from the server. Check your connection and try again.");
    await expectChosen(page);
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Ada Lovelace");

    await page.context().setOffline(false);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status")).toHaveText("Profile saved.");
    await page.reload();
    await expectChosen(page);
    expect(errors).toEqual([]);
  });
});

test.describe("display preferences", () => {
  test.use({ timezoneId: "UTC" });

  test("24-hour and decimal apply to the tracker as soon as they are saved, with no reload", async ({ page, db, workspace }) => {
    const start = new Date(startOfLocalDay(localDate(new Date(), "UTC"), "UTC").getTime() + 13 * 3_600_000);
    const end = new Date(start.getTime() + 5_400_000);
    await db`insert into time_entries (workspace_id, user_id, description, billable, started_at, ended_at, duration_seconds) values (${workspace.id}, ${workspace.userId}, 'Deep work', false, ${start}, ${end}, 5400)`;
    await page.goto("/tracker");
    const row = page.getByTestId("entry-row");
    await expect(row).toContainText("1:00 PM – 2:30 PM");
    await expect(row.getByTestId("entry-duration")).toHaveText("1:30:00");
    await page.evaluate(() => Object.assign(window, { sameDocument: true }));

    await page.getByLabel("Account menu").click();
    await page.locator('a[href="/profile"]').click();
    await page.getByLabel("Time format").selectOption("24h");
    await page.getByLabel("Duration format").selectOption("decimal");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status")).toHaveText("Profile saved.");
    await expect(page.getByLabel("Time format")).toHaveValue("24h");

    await page.getByRole("link", { name: "Time tracker" }).click();
    await expect(row).toContainText("13:00 – 14:30");
    await expect(row.getByTestId("entry-duration")).toHaveText("1.50");
    await expect(page.getByTestId("day-total")).toHaveText("1.50");
    await expect(page.getByTestId("week-total")).toHaveText("1.50");
    expect(await page.evaluate(() => "sameDocument" in window)).toBe(true);
  });
});
