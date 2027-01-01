// The top bar and the navigation sheet: the workspace switcher on a phone (CLK-118), menus that close (CLK-351), where
// the focus is after a switch and what a failed one says (CLK-370).
import type { Locator, Page, Route } from "@playwright/test";
import type postgres from "postgres";
import { expect, SIGNED_OUT, test, type Workspace } from "./fixtures/account";
import { logIn, submitted } from "./helpers";

const LONG_NAME = "Northwind-Consulting-and-Research-Partners-International-Holdings-Group-Ltd-EU"; // no break opportunity

/** The shared account collects a workspace per test: leave it this one, plus the ones named. */
async function onlyWorkspaces(db: postgres.Sql, workspace: Workspace, ...others: string[]) {
  await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
  for (const name of others) {
    const [other] = await db<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
    await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'owner')`;
  }
}

async function openSheet(page: Page) {
  await page.getByRole("button", { name: "Open menu" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("navigation", { name: "Main" })).toBeVisible();
  return sheet;
}

const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

/** Collects, from now on, each time `text` is put on the page where a screen reader says it by itself. */
async function announcements(page: Page, text: string) {
  await page.evaluate((said) => {
    const spoken: string[] = [];
    Object.assign(window, { spoken });
    // By the words' own node: one insertion can show in several records, and words put there again are a new node.
    const counted = new Set<Node>();
    const LIVE = '[role="alert"], [aria-live="assertive"]';
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.type === "characterData" ? [record.target] : record.addedNodes) {
          const element = node instanceof Element ? node : node.parentElement;
          const live = element?.closest(LIVE) ?? element?.querySelector(LIVE);
          if (live?.textContent !== said) continue;
          const words = [...live.childNodes].find((child) => child.textContent === said)!;
          if (!counted.has(words)) spoken.push(said);
          counted.add(words);
        }
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, text);
  return () => page.evaluate(() => (window as unknown as { spoken: string[] }).spoken);
}

/** Lets a held switch end with no answer, and returns once the page has had two frames to show what it makes of that. */
async function loseAnswer(page: Page, answer: () => void) {
  const failed = page.waitForEvent("requestfailed", (r) => r.method() === "POST");
  answer();
  await failed;
  await page.evaluate(() => new Promise((shown) => requestAnimationFrame(() => requestAnimationFrame(shown))));
}

/** Holds the switch posted from `path` until the returned function is called, then ends it as `end` does. */
async function holdSwitch(page: Page, end: (route: Route) => Promise<void>, path = "/tags") {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await held;
      await end(route);
    },
  );
  return release;
}

/** Counts the switches posted from /tags. */
function countSwitches(page: Page) {
  const sent = { count: 0 };
  page.on("request", (r) => r.method() === "POST" && new URL(r.url()).pathname === "/tags" && sent.count++);
  return sent;
}

const serverFails = (route: Route) => route.fulfill({ status: 500, contentType: "text/plain", body: "down" });

/** Opens the sheet on /tags with its switcher open, for a user who also has a "Second workspace". */
async function openSheetSwitcher(page: Page, db: postgres.Sql, workspace: Workspace) {
  await onlyWorkspaces(db, workspace, "Second workspace");
  await page.goto("/tags");
  const sheet = await openSheet(page);
  await sheet.getByTestId("workspace-switcher").locator("summary").click();
  const item = (name: string) => sheet.getByRole("menuitem", { name });
  return { sheet, current: item(workspace.name), other: item("Second workspace") };
}

/** Chooses the second workspace in the sheet on `path`, the switch held, and leaves the sheet to go on with the page. */
async function switchAndLeave(page: Page, db: postgres.Sql, workspace: Workspace, path: string, end = serverFails) {
  await onlyWorkspaces(db, workspace, "Second workspace");
  await page.goto(path);
  const sheet = await openSheet(page);
  await sheet.getByTestId("workspace-switcher").locator("summary").click();
  const answer = await holdSwitch(page, end, path);
  await sheet.getByRole("menuitem", { name: "Second workspace" }).click();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  return { sheet, answer };
}

const REFUSED = "Couldn't switch workspace. Try again.";
const UNCONFIRMED = "Couldn't confirm the switch. Reload to see which workspace you're in.";

/**
 * The page is held still while a switch is on its way (CLK-379), so a person is only busy on it again once the ten
 * seconds have passed: the sheet has then opened to say so, and they close it. Needs `page.clock.install()`.
 */
async function waitOutTheLimit(page: Page, sheet: Locator) {
  await expect(page.locator("main")).toHaveAttribute("inert", "");
  await page.clock.runFor(10_000);
  await expect(sheet.getByRole("alert")).toHaveText(UNCONFIRMED);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.locator("main")).not.toHaveAttribute("inert");
}

const connectionLost = (route: Route) => route.abort("internetdisconnected");
/** The server gets the switch and does it; its answer never arrives. */
const answerLost = async (route: Route) => {
  await route.fetch();
  await route.abort("connectionreset");
};

/** The sheet after a switch that got no answer: it claims no workspace, offers no second try, only a reload. */
async function expectUnconfirmed(sheet: Locator) {
  await expect(sheet.getByRole("alert")).toHaveText(UNCONFIRMED);
  await expect(sheet.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await expect(sheet.getByRole("button", { name: "Reload" })).toBeInViewport({ ratio: 1 });
  await expect(sheet.getByRole("button", { name: "Reload" })).not.toBeFocused(); // a key pressed now reloads nothing
  await expect(sheet.getByTestId("workspace-name")).toHaveCount(0);
  await expect(sheet.getByTestId("workspace-switcher")).toHaveCount(0);
  await expect(sheet.getByRole("status")).toHaveCount(0);
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("the navigation sheet switches the workspace, marks the current one and closes", async ({ page, db, workspace }) => {
    await onlyWorkspaces(db, workspace, LONG_NAME);
    await page.goto("/tags");
    const sheet = await openSheet(page);
    await expect(sheet.getByTestId("workspace-name")).toHaveText(workspace.name);
    await sheet.getByTestId("workspace-switcher").locator("summary").click();
    await expect(sheet.getByRole("menuitem", { name: workspace.name })).toHaveAttribute("aria-current", "true");
    const other = sheet.getByRole("menuitem", { name: LONG_NAME });
    await expect(other).not.toHaveAttribute("aria-current");
    await expect(other).toBeInViewport({ ratio: 1 });
    expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    expect(await pageWidth(page)).toBeLessThanOrEqual(375);

    // The switch is held at the server: the sheet waits for the answer, with the pressed item working and focused.
    const answer = await holdSwitch(page, (route) => route.continue());
    await other.click();
    await expect(other).toHaveAttribute("aria-busy", "true");
    await expect(other).toBeDisabled();
    await expect(other).toBeFocused();
    await expect(sheet).toBeVisible();
    answer();
    await expect(page).toHaveURL(/\/tracker$/);
    await expect(sheet).toBeHidden();
    const reopened = await openSheet(page);
    await expect(reopened.getByTestId("workspace-name")).toHaveText(LONG_NAME);
    expect(await pageWidth(page)).toBeLessThanOrEqual(375);
  });

  test("a slow switch is sent once, and a refusal is said in the sheet, where it can be sent again", async ({ page, db, workspace }) => {
    const { sheet, current, other } = await openSheetSwitcher(page, db, workspace);
    const sent = countSwitches(page);
    const answer = await holdSwitch(page, serverFails);
    await other.click();
    await expect(other).toHaveAttribute("aria-busy", "true");
    await expect(other).toBeDisabled();
    await expect(current).toBeDisabled();
    await expect(sheet.getByRole("status")).toHaveText("Switching workspace…");
    // No second choice while the switch is on its way.
    await other.press("Enter");
    await current.click({ force: true });
    await expect(sheet.getByRole("alert")).toHaveCount(0);

    await other.focus(); // the other item took it: the answer must leave it where it is
    answer();
    await expect(sheet.getByRole("alert")).toHaveText(REFUSED);
    await expect(sheet.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(sheet.getByTestId("workspace-name")).toHaveText(workspace.name);
    await expect(sheet.getByRole("button", { name: "Reload" })).toHaveCount(0);
    await expect(sheet.getByRole("status")).toHaveCount(0);
    await expect(other).toBeEnabled();
    await expect(other).not.toHaveAttribute("aria-busy");
    await expect(other).toBeFocused();
    expect(sent.count).toBe(1);
    expect(await pageWidth(page)).toBeLessThanOrEqual(375);

    // The same item sends it again, and a success closes the sheet.
    await page.unrouteAll();
    await other.click();
    await expect(page).toHaveURL(/\/tracker$/);
    await expect(sheet).toBeHidden();
    await expect((await openSheet(page)).getByTestId("workspace-name")).toHaveText("Second workspace");
  });

  test("the sheet closes on Escape, X and the backdrop while a switch gets no answer", async ({ page, db, workspace }) => {
    const { sheet, other } = await openSheetSwitcher(page, db, workspace);
    const sent = countSwitches(page);
    await holdSwitch(page, serverFails); // never released
    await other.click();
    await expect(other).toHaveAttribute("aria-busy", "true");

    const closes = [
      () => page.keyboard.press("Escape"),
      () => sheet.getByRole("button", { name: "Close" }).click(),
      () => page.mouse.click(350, 400),
    ];
    for (const close of closes) {
      await close();
      await expect(sheet).toBeHidden();
      // Open again, it says the switch is still on its way and takes no other choice.
      await openSheet(page);
      await expect(sheet.getByRole("status")).toHaveText("Switching workspace…");
      await sheet.getByTestId("workspace-switcher").locator("summary").click();
      await expect(other).toBeDisabled();
    }
    expect(sent.count).toBe(1);
  });

  test("a switch still unanswered after ten seconds is called unconfirmed, in the sheet opened for it", async ({ page, db, workspace }) => {
    await page.clock.install();
    const { sheet, other } = await openSheetSwitcher(page, db, workspace);
    await holdSwitch(page, serverFails); // never released
    await other.click();
    await expect(other).toHaveAttribute("aria-busy", "true");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await page.clock.runFor(10_000);
    await expectUnconfirmed(sheet);
    await expect(sheet.locator(":focus")).toHaveText(UNCONFIRMED); // the sheet opened by itself: on its message
    await sheet.getByRole("button", { name: "Reload" }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: "Tags" })).toBeVisible();
  });

  for (const [failure, end, text] of [
    ["the server fails", serverFails, REFUSED],
    ["the connection is lost", connectionLost, UNCONFIRMED],
  ] as const) {
    test(`a sheet closed during a switch opens again to say that ${failure}`, async ({ page, db, workspace }) => {
      const { sheet, other } = await openSheetSwitcher(page, db, workspace);
      const answer = await holdSwitch(page, end);
      await other.click();
      await expect(other).toHaveAttribute("aria-busy", "true");
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      answer();
      await expect(sheet.getByRole("alert")).toHaveText(text);
      await expect(sheet.getByRole("alert")).toBeInViewport({ ratio: 1 });
      await expect(sheet.locator(":focus")).toHaveText(text);
    });
  }

  test("the sheet stays shut over the timer's description being typed when the server refuses", async ({ page, db, workspace }) => {
    await page.clock.install();
    const { sheet, answer } = await switchAndLeave(page, db, workspace, "/tracker");
    await waitOutTheLimit(page, sheet);
    const field = page.getByRole("textbox", { name: "Description" });
    await field.click();
    await field.pressSequentially("Quarterly");
    const answered = page.waitForResponse((r) => r.request().method() === "POST");
    answer();
    await (await answered).finished();
    await field.press("Space");
    await field.pressSequentially("review");
    await expect(field).toHaveValue("Quarterly review");
    await expect(field).toBeFocused();
    await expect(sheet).toHaveCount(0);
    await expect((await openSheet(page)).getByRole("alert")).toHaveText(REFUSED);
  });

  test("the sheet stays shut over another dialog", async ({ page, db, workspace }) => {
    await page.clock.install();
    const [client] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, 'Acme') returning id`;
    await db`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${client!.id}, 'Website', '#2563eb')`;
    const { sheet, answer } = await switchAndLeave(page, db, workspace, "/clients");
    await waitOutTheLimit(page, sheet);
    await page.getByRole("button", { name: "More actions for Acme" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    const confirm = page.getByRole("dialog", { name: 'Archive "Acme"?' });
    await expect(confirm).toBeVisible();
    const answered = page.waitForResponse((r) => r.request().method() === "POST");
    answer();
    await (await answered).finished();
    await expect(page.getByTestId("switch-notice")).toHaveText(REFUSED);
    await expect(page.locator('[data-slot="sheet-content"]')).toHaveCount(0);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await openSheet(page);
    await expect(sheet.getByRole("alert")).toHaveText(REFUSED);
  });

  test("after a switch from the sheet the focus is on the button that opens it", async ({ page, db, workspace }) => {
    const { sheet, other } = await openSheetSwitcher(page, db, workspace);
    await other.press("Enter");
    await expect(page).toHaveURL(/\/tracker$/);
    await expect(sheet).toBeHidden();
    // The sheet, with its switcher, is closed: its button is the way back to it.
    await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
  });

  for (const width of [320, 375]) {
    test(`at ${width}px, when the server refuses with the menu shut, its button shows a sign, said once, and the focus stays`, async ({ page, db, workspace }) => {
      await page.clock.install();
      await page.setViewportSize({ width, height: 812 });
      const { sheet, answer } = await switchAndLeave(page, db, workspace, "/tracker");
      await waitOutTheLimit(page, sheet);
      const field = page.getByRole("textbox", { name: "Description" });
      await field.click();
      await field.pressSequentially("Quarterly");
      const spoken = await announcements(page, REFUSED);
      answer();

      const menu = page.getByRole("button", { name: "Open menu" });
      await expect(menu.getByTestId("switch-failed")).toBeInViewport({ ratio: 1 });
      await expect(menu).toHaveAccessibleDescription(REFUSED);
      await expect(field).toBeFocused();
      await expect(sheet).toHaveCount(0);
      expect(await spoken()).toEqual([REFUSED]);
      expect(await pageWidth(page)).toBeLessThanOrEqual(width);

      // The menu says it where the choice was made; once seen, the sign is gone.
      await openSheet(page);
      await expect(sheet.getByRole("alert")).toHaveText(REFUSED);
      await expect(sheet.getByRole("alert")).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(page.getByTestId("switch-failed")).toHaveCount(0);

      // The switch did not reach the server: the old workspace is still the active one.
      await page.unrouteAll();
      await page.reload();
      await expect((await openSheet(page)).getByTestId("workspace-name")).toHaveText(workspace.name);
    });
  }

  test("an answer lost after ten seconds is said once, and leaves the focus on Reload", async ({ page, db, workspace }) => {
    await page.clock.install();
    const { sheet, other } = await openSheetSwitcher(page, db, workspace);
    const answer = await holdSwitch(page, connectionLost);
    await other.click();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    const spoken = await announcements(page, UNCONFIRMED);
    await page.clock.runFor(10_000);
    await expectUnconfirmed(sheet);
    const reload = sheet.getByRole("button", { name: "Reload" });
    await reload.focus();

    await loseAnswer(page, answer);
    expect(await spoken()).toEqual([UNCONFIRMED]);
    await expect(reload).toBeFocused();
  });

  test("an answer lost after ten seconds does not reopen a menu closed since", async ({ page, db, workspace }) => {
    await page.clock.install();
    const { sheet, other } = await openSheetSwitcher(page, db, workspace);
    const answer = await holdSwitch(page, connectionLost);
    await other.click();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    const spoken = await announcements(page, UNCONFIRMED);
    await page.clock.runFor(10_000);
    await expectUnconfirmed(sheet);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    await loseAnswer(page, answer);
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId("switch-failed")).toHaveCount(0);
    expect(await spoken()).toEqual([UNCONFIRMED]);
  });

  test("a failure behind another dialog is still said", async ({ page, db, workspace }) => {
    await page.clock.install();
    const [client] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, 'Acme') returning id`;
    await db`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${client!.id}, 'Website', '#2563eb')`;
    const { sheet, answer } = await switchAndLeave(page, db, workspace, "/clients");
    await waitOutTheLimit(page, sheet);
    await page.getByRole("button", { name: "More actions for Acme" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await expect(page.getByRole("dialog", { name: 'Archive "Acme"?' })).toBeVisible();
    const spoken = await announcements(page, REFUSED);
    answer();
    await expect.poll(spoken).toEqual([REFUSED]);
    // The dialog hides the rest of the page from a screen reader, so the words must be outside what it hid.
    expect(await page.getByTestId("switch-notice").evaluate((el) => el.closest('[aria-hidden="true"], [inert]') === null)).toBe(true);
  });

  test("an answer lost after the server switched names no workspace, and Reload shows the new one", async ({ page, db, workspace }) => {
    const { sheet, other } = await openSheetSwitcher(page, db, workspace);
    const answer = await holdSwitch(page, answerLost);
    await other.click();
    answer();
    await expectUnconfirmed(sheet);
    await page.unrouteAll();
    await sheet.getByRole("button", { name: "Reload" }).click();
    await expect(sheet).toBeHidden();
    await expect((await openSheet(page)).getByTestId("workspace-name")).toHaveText("Second workspace");
  });

  test("a switch after the cookies are gone is unconfirmed, and Reload asks to log in", async ({ page, db, workspace }) => {
    const { sheet, other } = await openSheetSwitcher(page, db, workspace);
    await page.context().clearCookies(); // as logging out in another tab does
    await other.click();
    await expectUnconfirmed(sheet);
    await sheet.getByRole("button", { name: "Reload" }).click();
    await expect(page).toHaveURL(/\/login/);
  });

  test("with one workspace the sheet shows its whole name and no control", async ({ page, db, workspace }) => {
    await onlyWorkspaces(db, workspace);
    await db`update workspaces set name = ${LONG_NAME} where id = ${workspace.id}`;
    await page.goto("/tracker");
    const sheet = await openSheet(page);
    const name = sheet.getByTestId("workspace-name");
    await expect(name).toHaveText(LONG_NAME);
    await expect(name).toBeInViewport({ ratio: 1 });
    // The top bar has no room for it here, so the sheet is the one place it can be read: not cut off.
    expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await expect(sheet.getByTestId("workspace-switcher")).toHaveCount(0);
    expect(await pageWidth(page)).toBeLessThanOrEqual(375);
  });
});

test("from 640px the switcher is in the top bar only, not in the sheet too", async ({ page, db, workspace }) => {
  await onlyWorkspaces(db, workspace, "Second workspace");
  await page.setViewportSize({ width: 700, height: 800 });
  await page.goto("/tracker");
  await expect(page.getByTestId("topbar").getByTestId("workspace-switcher")).toBeVisible();
  await expect((await openSheet(page)).getByTestId("workspace-switcher")).toBeHidden();
});

for (const choice of ["another workspace", "the workspace you're already in"] as const) {
  test(`after choosing ${choice} in the top bar the focus is on its switcher`, async ({ page, db, workspace }) => {
    await onlyWorkspaces(db, workspace, "Second workspace");
    const name = choice === "another workspace" ? "Second workspace" : workspace.name;
    await page.goto("/tags");
    const button = page.getByTestId("topbar").getByTestId("workspace-switcher").locator("summary");
    await button.press("Enter");
    await page.getByRole("menuitem", { name }).press("Enter");
    await expect(page).toHaveURL(/\/tracker$/);
    await expect(page.getByTestId("workspace-name")).toHaveText(name);
    await expect(button).toBeFocused();
  });
}

test.describe("on a session that ends", () => {
  test.use(SIGNED_OUT); // its own session, not the worker's shared one

  test("a switch that ends at the login page moves no focus after the next login", async ({ page, db, account, workspace }) => {
    await onlyWorkspaces(db, workspace, "Second workspace");
    await page.goto("/login");
    await logIn(page, account.email);
    await expect(page).toHaveURL(/\/tracker$/);
    const button = page.getByTestId("topbar").getByTestId("workspace-switcher").locator("summary");
    await button.click();
    // This context's session ends while the menu is open: the cookie stays, the switch is answered with the login page.
    const [cookie] = (await page.context().cookies()).filter((c) => c.name.includes("session_token"));
    await db`delete from session where token = ${decodeURIComponent(cookie!.value).split(".")[0]!}`;
    await page.getByRole("menuitem", { name: "Second workspace" }).click();
    await expect(page).toHaveURL(/\/login/);
    await logIn(page, account.email);
    await expect(page.getByTestId("workspace-name")).toHaveText(workspace.name);
    await expect(button).not.toBeFocused();
  });
});

for (const width of [375, 1440]) {
  test(`at ${width}px the top bar has no Help or Notifications button`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/tracker");
    await expect(page.getByTestId("topbar").getByRole("button", { name: "Theme" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Help" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Notifications" })).toHaveCount(0);
  });
}

// CLK-351: a menu left open covers the page that was opened from it.
const accountButton = (page: Page) => page.getByLabel("Account menu");
const profileLink = (page: Page) => page.getByRole("menuitem", { name: "Profile" });

for (const [from, what] of [["/tracker", "another page"], ["/profile", "the page you're already on"]] as const) {
  test(`the account menu closes when its link opens ${what}`, async ({ page }) => {
    await page.goto(from);
    await accountButton(page).click();
    await profileLink(page).click();
    await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
    await expect(profileLink(page)).toBeHidden();
    await expect(accountButton(page)).toBeFocused();
  });
}

test("the account menu closes after its link is chosen with the keyboard, and the focus is on its button", async ({ page }) => {
  await page.goto("/tracker");
  await accountButton(page).press("Enter");
  await page.keyboard.press("Tab");
  await expect(profileLink(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/profile$/);
  await expect(profileLink(page)).toBeHidden();
  await expect(accountButton(page)).toBeFocused();
});

// The workspace menu has no links: each of its items posts the switch, and the tracker opens in a shell made anew, so
// there is no button of the old menu to give the focus back to.
for (const [from, choice] of [["/tags", "another workspace"], ["/tracker", "the workspace you're already in"]] as const) {
  test(`the workspace menu closes when the tracker opens from it, choosing ${choice}`, async ({ page, db, workspace }) => {
    await onlyWorkspaces(db, workspace, "Second workspace");
    const name = choice === "another workspace" ? "Second workspace" : workspace.name;
    await page.goto(from);
    const button = page.getByTestId("workspace-switcher").locator("summary");
    await button.click();
    await submitted(page, () => page.getByRole("menuitem", { name }).click());
    await expect(page).toHaveURL(/\/tracker$/);
    await expect(page.getByTestId("workspace-name")).toHaveText(name);
    await expect(page.getByRole("menuitem", { name })).toBeHidden();
  });
}

// CLK-44: the account menu's trigger is a button, and the menu works from the keyboard.
const accountTrigger = (page: Page) => page.getByRole("button", { name: /account/i });

test("the account menu's trigger is a button, named with the initials it shows", async ({ page }) => {
  await page.goto("/tracker");
  const button = accountTrigger(page);
  await expect(button).toHaveText("EO");
  await expect(button).toHaveAccessibleName("Account menu EO");
  await expect(button).toHaveAttribute("aria-haspopup", "menu");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByLabel("Account menu", { exact: true })).toHaveCount(1); // what `pnpm hg click --label` asks for
});

for (const key of ["Enter", "Space"]) {
  test(`${key} opens the account menu, the arrows move in it, and Escape closes it back to its button`, async ({ page }) => {
    await page.goto("/tracker");
    const button = accountTrigger(page);
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await button.press(key);
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("menu")).toBeVisible();

    const profile = profileLink(page);
    const logOutItem = page.getByRole("menuitem", { name: "Log out" });
    for (const [press, item] of [
      ["ArrowDown", profile], ["ArrowDown", logOutItem], ["ArrowDown", profile], ["ArrowUp", logOutItem],
      ["Home", profile], ["End", logOutItem],
    ] as const) {
      await page.keyboard.press(press);
      await expect(item).toBeFocused();
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-expanded", "false");
  });
}

test("an account menu opened before the scripts load is not called closed once they have", async ({ page }) => {
  let load = () => {};
  const held = new Promise<void>((resolve) => (load = resolve));
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/tracker", { waitUntil: "domcontentloaded" });
  await accountTrigger(page).click();
  await expect(page.getByRole("menu")).toBeVisible();
  load();
  await expect(accountTrigger(page)).toHaveAttribute("aria-expanded", "true");
});

test.describe("on a session of its own", () => {
  test.use(SIGNED_OUT); // logging out would end the worker's shared session

  test("Log out chosen with the keyboard lands on the login page", async ({ page, account }) => {
    await page.goto("/login");
    await logIn(page, account.email);
    await expect(page).toHaveURL(/\/tracker$/);
    await accountTrigger(page).press("Enter");
    await page.keyboard.press("ArrowUp");
    await expect(page.getByRole("menuitem", { name: "Log out" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/login$/);
  });
});
