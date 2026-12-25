import type { Page, Route } from "@playwright/test";
import type postgres from "postgres";
import { localDate, startOfLocalDay } from "../../src/lib/time";
import { expect, test } from "./fixtures/account";
import { PASSWORD, submitted } from "./helpers";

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
  const served = await page.evaluate((html) => new DOMParser().parseFromString(html, "text/html").querySelector('[data-testid="user-menu"] summary')?.textContent, await response!.text());
  await page.waitForLoadState("networkidle");

  expect(await page.evaluate(() => typeof Intl.Segmenter)).toBe("undefined");
  expect(served).toBe("सीश");
  await expect.soft(page.getByLabel("Account menu"), "the same initials after hydration").toHaveText("सीश");
  expect(errors).toEqual([]);
});

test.describe("a save that did not happen", () => {
  test.use({ timezoneId: "UTC" });

  const CHOSEN = { "Time zone": "Asia/Tokyo", "Week starts on": "sunday", "Date format": "YYYY-MM-DD", "Time format": "24h", "Duration format": "decimal" };

  const NO_ANSWER = "Couldn't confirm that your profile was saved: no answer from the server. Check your connection and try again.";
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
      // A new alert each time, so that it is announced again; the mark also shows this is not the first answer's.
      await expect(page.locator('[data-testid="form-error"]:not([data-seen])'), `attempt ${attempt}`).toHaveText("Enter your name (up to 80 characters).");
      await page.getByTestId("form-error").evaluate((el) => el.setAttribute("data-seen", ""));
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
    await expect(page.getByTestId("form-error")).toHaveText(NO_ANSWER);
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

test.describe("a save that failed says why (CLK-307)", () => {
  test.use({ timezoneId: "UTC" });

  const save = (page: Page) => page.getByRole("button", { name: "Save changes" }).click();
  const alert = (page: Page) => page.getByTestId("form-error");

  async function chooseWeekStart(page: Page) {
    await page.goto("/profile");
    await page.getByLabel("Week starts on").selectOption("saturday");
  }

  const weekStart = async (db: postgres.Sql, userId: string) =>
    (await db<{ week_start: string }[]>`select week_start from "user" where id = ${userId}`)[0]?.week_start;

  async function onSave(page: Page, handle: (route: Route) => Promise<unknown>) {
    await page.route("**/profile", (route) => (route.request().method() === "POST" ? handle(route) : route.fallback()));
  }

  test("a save whose answer is lost is not called unsaved", async ({ page, db, workspace }) => {
    await chooseWeekStart(page);
    await onSave(page, async (route) => {
      await route.fetch();
      await route.abort();
    });
    await save(page);
    await expect(alert(page)).toHaveText("Couldn't confirm that your profile was saved: no answer from the server. Check your connection and try again.");
    expect(await weekStart(db, workspace.userId)).toBe("saturday");
  });

  test("signed out without a cookie: says so, and logging in again in a new tab saves the same choices", async ({ page, db, account, workspace }) => {
    await chooseWeekStart(page);
    await page.context().clearCookies();
    await save(page);
    await expect(alert(page)).toHaveText("Couldn't save your profile: you are signed out. Log in in a new tab, then try again.");
    await expect(page.getByLabel("Week starts on")).toHaveValue("saturday");

    const opened = page.waitForEvent("popup");
    await page.getByRole("link", { name: "Log in in a new tab" }).click();
    const login = await opened;
    // A click before the page is hydrated posts the form natively, which login answers with a 500 (no-referrer sends
    // `Origin: null`): a bug with its own ticket. So wait until the scripts are in and have run.
    await login.waitForLoadState("networkidle");
    await login.getByLabel("Email").fill(account.email);
    await login.getByLabel("Password").fill(PASSWORD);
    await submitted(login, () => login.getByRole("button", { name: "Log in" }).click());
    await expect(login.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();

    await submitted(page, () => save(page));
    await expect(page.getByRole("status")).toHaveText("Profile saved.");
    expect(await weekStart(db, workspace.userId)).toBe("saturday");
  });

  test("a server error is not blamed on the connection", async ({ page, db, workspace }) => {
    await chooseWeekStart(page);
    // Only this worker's user: the database is shared with the tests running beside this one.
    const name = `fail_${workspace.id.replaceAll("-", "")}`;
    await db.unsafe(`create function ${name}() returns trigger language plpgsql as $$ begin raise exception 'forced'; end $$`);
    await db.unsafe(`create trigger ${name} before update on "user" for each row when (old.id = '${workspace.userId}') execute function ${name}()`);
    try {
      await save(page);
      await expect(alert(page)).toHaveText("Couldn't confirm that your profile was saved: something went wrong on the server. Try again, or reload the page.");
      await expect(page.getByLabel("Week starts on")).toHaveValue("saturday");
    } finally {
      await db.unsafe(`drop trigger ${name} on "user"`);
      await db.unsafe(`drop function ${name}()`);
    }
  });

  test("a tab left open across a deploy says to reload", async ({ page }) => {
    await chooseWeekStart(page);
    await onSave(page, (route) => route.continue({ headers: { ...route.request().headers(), "next-action": "0".repeat(42) } }));
    await save(page);
    await expect(alert(page)).toHaveText("Couldn't save your profile: the app was updated after this page was opened. Reload the page.");
    await expect(page.getByLabel("Week starts on")).toHaveValue("saturday");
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

test("a dropdown draws its own arrow, a click on it lands in the field, and forced colors gets the browser's arrow back", async ({ page }) => {
  await page.goto("/profile");
  const zone = page.getByLabel("Time zone");
  await expect(zone).toHaveCSS("appearance", "none");
  await expect(zone).toHaveCSS("background-image", /^url\("data:image\/svg\+xml/);

  const box = (await zone.boundingBox())!;
  await zone.click({ position: { x: box.width - 8, y: box.height / 2 } });
  await expect(zone).toBeFocused();

  await page.emulateMedia({ forcedColors: "active" });
  await expect(zone).toHaveCSS("appearance", "auto");
  await expect(zone).toHaveCSS("background-image", "none");
});
