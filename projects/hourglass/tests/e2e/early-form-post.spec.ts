// CLK-374: a form pressed before the scripts have loaded reaches its server action, and Next's same-origin check on
// those posts still refuses every other origin. The scripts are held back, not slowed: nothing here waits on a clock.
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import type { Locator, Page, Request } from "@playwright/test";
import { PASSWORD_CHANGED_MESSAGE } from "../../src/lib/password-changed";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { logIn, PASSWORD, signInNewPerson, submitted, uniqueEmail } from "./helpers";
import { createInvite, invitePerson } from "./team-steps";

const SCRIPTS = /\/_next\/static\/.*\.js/;

/** Holds every script chunk until the returned function runs: the page is shown and can be filled in, and React hears nothing. */
async function holdScripts(page: Page) {
  let load = () => {};
  const held = new Promise<void>((resolve) => (load = resolve));
  await page.route(SCRIPTS, async (route) => {
    await held;
    await route.continue();
  });
  return load;
}

/** Opens `path` with its scripts held, so whatever is pressed on it, or on the page that answers, is pressed early. */
async function openEarly(page: Page, path: string) {
  await page.unroute(SCRIPTS);
  const loadScripts = await holdScripts(page);
  // Not "load": that event waits for the held scripts.
  await page.goto(path, { waitUntil: "domcontentloaded" });
  return loadScripts;
}

/** A press the browser answers by itself, as a navigation, while the scripts are still held. Returns the status. */
async function postedByTheBrowser(page: Page, button: Locator) {
  const answer = page.waitForResponse((r) => r.request().method() === "POST" && r.request().isNavigationRequest());
  await button.click();
  return (await answer).status();
}

const session = async (page: Page) => (await page.context().cookies()).filter((c) => c.name.includes("session_token"));

test.describe("signed out, before the scripts load", () => {
  test.use(SIGNED_OUT);

  test("login logs in and goes where it was asked to", async ({ page, account }) => {
    await openEarly(page, "/login?next=%2Fteam");
    await page.getByLabel("Email").fill(account.email);
    await page.getByLabel("Password").fill(PASSWORD);
    expect(await postedByTheBrowser(page, page.getByRole("button", { name: "Log in" }))).toBe(303);
    await expect(page).toHaveURL(/\/team$/);
    await expect(page.getByRole("heading", { level: 1, name: "Team" })).toBeVisible();
    expect(await session(page)).toHaveLength(1);
  });

  test("a wrong password shows the login page with its own message", async ({ page, account }) => {
    await openEarly(page, "/login?next=%2Fteam");
    await page.getByLabel("Email").fill(account.email);
    await page.getByLabel("Password").fill("wrong-password-1");
    expect(await postedByTheBrowser(page, page.getByRole("button", { name: "Log in" }))).toBe(200);
    await expect(page.getByTestId("form-error")).toHaveText("Invalid email or password.");
    await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
    await expect(page).toHaveURL(/\/login\?next=%2Fteam$/);
    expect(await session(page)).toHaveLength(0);
  });
});

test.describe("deleting an account, before the scripts load", () => {
  test.use(SIGNED_OUT);

  test("a wrong password keeps it and says so, and the right one on the page that answers deletes it", async ({ page, db }) => {
    const { email } = await signInNewPerson(page, db, { email: uniqueEmail("early-leaving") });
    const alive = () => db`select 1 from "user" where email = ${email}`;
    const press = () => postedByTheBrowser(page, page.getByRole("button", { name: "Delete my account" }));

    await openEarly(page, "/account/delete");
    await page.getByLabel("Your password").fill("wrong-password-1");
    expect(await press()).toBe(200);
    await expect(page.getByTestId("form-error")).toHaveText("That password is not correct.");
    await expect(page.getByText(`You are deleting the account of ${email}.`)).toBeVisible();
    expect(await alive()).toHaveLength(1);

    await page.getByLabel("Your password").fill(PASSWORD);
    expect(await press()).toBe(303);
    await expect(page).toHaveURL(/\/account\/deleted$/);
    await expect(page.getByRole("heading", { level: 1, name: "Your account is deleted" })).toBeVisible();
    expect(await session(page)).toHaveLength(0);
    expect(await alive()).toHaveLength(0);
  });
});

// The Team page's buttons open dialogs and menus, so they answer once the scripts have loaded; the invitee's do not wait.
test("an owner invites, revokes and changes a role, and the invitee signs up and accepts before the scripts load", async ({ page, browser, db, workspace, addMember }) => {
  const invites = () => db<{ email: string }[]>`select email from workspace_invites where workspace_id = ${workspace.id} and accepted_at is null`;
  const inviteeEmail = uniqueEmail("early-invitee");
  const revokedEmail = uniqueEmail("revoked");

  await page.goto("/team");
  await invitePerson(page, revokedEmail);
  await page.goto("/team?tab=invites");
  await page.getByRole("button", { name: `Revoke the invite for ${revokedEmail}` }).click();
  await submitted(page, () => page.getByRole("dialog").getByRole("button", { name: "Revoke invite" }).click());
  await expect(page.getByTestId("invite-row")).toHaveCount(0);
  expect(await invites()).toHaveLength(0);

  await addMember("Max Member");
  await page.goto("/team");
  const max = page.getByTestId("member-row").filter({ hasText: "Max Member" });
  await max.getByLabel("Role for Max Member").click();
  await page.getByRole("menuitemradio", { name: "Admin" }).click();
  await submitted(page, () => page.getByRole("dialog").getByRole("button", { name: "Make admin" }).click());
  await expect(max.getByTestId("role-badge")).toHaveText("Admin");

  const link = await createInvite(page, inviteeEmail);
  const token = link.split("/invite/")[1]!;
  const context = await browser.newContext(SIGNED_OUT);
  const invitee = await context.newPage();
  // Sign-up wraps its action (it adds the time zone), so React keeps the press and sends it once the scripts arrive.
  const loadScripts = await openEarly(invitee, `/signup?invite=${token}`);
  await invitee.getByLabel("Your name").fill("Ina Invitee");
  await invitee.getByLabel("Password").fill(PASSWORD);
  await submitted(invitee, async () => {
    await invitee.getByRole("button", { name: "Create account" }).click();
    loadScripts();
  });
  // The button, not only the address: the redirect has to be on screen before the page is opened again.
  await expect(invitee.getByRole("button", { name: "Accept invite" })).toBeVisible();
  await expect(invitee).toHaveURL(new RegExp(`/invite/${token}$`));

  await openEarly(invitee, `/invite/${token}`);
  expect(await postedByTheBrowser(invitee, invitee.getByRole("button", { name: "Accept invite" }))).toBe(303);
  await expect(invitee).toHaveURL(/\/tracker$/);
  await expect(invitee.getByTestId("workspace-name")).toHaveText(workspace.name);
  await context.close();
});

// The settings forms send their own workspace with the action, so the browser must not post them by itself (CLK-377).
test("an owner changes the currency and saves a rate, each pressed before the scripts load and sent once they arrive", async ({ page, db, workspace }) => {
  const sentOnceLoaded = async (button: string, loadScripts: () => void) => {
    await submitted(page, async () => {
      await page.getByRole("button", { name: button }).click();
      loadScripts();
    });
    await expect(page).toHaveURL(/\/settings$/);
  };

  const currencyLoad = await openEarly(page, "/settings");
  await page.getByLabel("Currency", { exact: true }).selectOption("EUR");
  await sentOnceLoaded("Update currency", currencyLoad);
  await expect(page.getByText("Currency updated to EUR.")).toBeVisible();
  await expect(page.getByLabel("Currency", { exact: true })).toHaveValue("EUR");

  // Refused: the rate typed before the form could hear it is still there.
  const rate = page.getByLabel("Default hourly rate (EUR)");
  const refusedLoad = await openEarly(page, "/settings");
  await rate.fill("50.555");
  await sentOnceLoaded("Save rate", refusedLoad);
  await expect(rate).toHaveAccessibleDescription(/^Use at most 2 decimals for EUR\./);
  await expect(rate).toHaveValue("50.555");

  const rateLoad = await openEarly(page, "/settings");
  await rate.fill("50");
  await sentOnceLoaded("Save rate", rateLoad);
  await expect(page.getByRole("list", { name: "Rate history" }).getByRole("listitem")).toContainText(["50.00 EUR per hour, from the beginning"]);
  const rows = await db`select currency, rate_minor from billable_rates where workspace_id = ${workspace.id}`;
  expect([...rows]).toEqual([{ currency: "EUR", rate_minor: 5000 }]);
});

// The list pages' add form is a client function for the same reason (CLK-397).
test("a client and a tag added with a press before the scripts load are each sent once they arrive", async ({ page, db, workspace }) => {
  const added = async (path: string, noun: "client" | "tag", name: string) => {
    const loadScripts = await openEarly(page, path);
    await page.getByLabel(`New ${noun} name`).fill(name);
    await submitted(page, async () => {
      await page.getByRole("button", { name: "Add", exact: true }).click();
      loadScripts();
    });
    await expect(page.getByTestId(`${noun}-row`)).toContainText([name]);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  };
  await added("/clients", "client", "Early Client");
  await added("/tags", "tag", "Early Tag");
  const rows = await db`select name from clients where workspace_id = ${workspace.id} union all select name from tags where workspace_id = ${workspace.id}`;
  expect(rows.map((r) => r.name).sort()).toEqual(["Early Client", "Early Tag"]);
});

test("switching workspace and saving the profile work when pressed before the scripts load", async ({ page, db, workspace }) => {
  const other = `Other ${workspace.id.slice(0, 8)}`;
  const [row] = await db<{ id: string }[]>`insert into workspaces (name) values (${other}) returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${row!.id}, ${workspace.userId}, 'owner')`;

  // The switch is kept until the scripts arrive: this tab then holds the page still while it moves (CLK-379).
  const loadSwitch = await openEarly(page, "/tracker");
  await page.getByTestId("workspace-switcher").locator("summary").click();
  await submitted(page, async () => {
    await page.getByRole("menuitem", { name: other }).click();
    loadSwitch();
  });
  await expect(page.getByTestId("workspace-name")).toHaveText(other);

  // Valid whether the profile form passes its action directly (posted at once) or wraps it (kept until the scripts arrive).
  const loadScripts = await openEarly(page, "/profile");
  await page.getByLabel("Name", { exact: true }).fill("Early Bird");
  await submitted(page, async () => {
    await page.getByRole("button", { name: "Save changes" }).click();
    loadScripts();
  });
  await expect(page.getByRole("status").filter({ hasText: "Profile saved." })).toBeVisible();
  const [user] = await db<{ name: string }[]>`select name from "user" where id = ${workspace.userId}`;
  expect(user?.name).toBe("Early Bird");
});

test.describe("on their own account, before the scripts load", () => {
  // Not UTC: an account made by an early press must still get the browser's own zone (CLK-401).
  test.use({ ...SIGNED_OUT, timezoneId: "America/Chicago" });

  test("sign-up, password, sessions, log out, log in and the welcome page each work or say why not", async ({ page, db }) => {
    const email = uniqueEmail("early");
    const loadScripts = await openEarly(page, "/signup");
    await page.getByLabel("Your name").fill("Eli Early");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByLabel("Workspace name").fill("Early Studio");
    // The one post is held, so the form is still on screen when the scripts have run.
    let posts = 0;
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route(
      (url) => url.pathname === "/signup",
      async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        posts++;
        await answered;
        await route.continue();
      },
    );
    // Pressed twice: an impatient visitor still makes one account (CLK-401).
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByTestId("late-scripts")).toHaveCount(1);
    await submitted(page, async () => {
      loadScripts();
      await expect(page.getByTestId("late-scripts")).toHaveCount(0);
      answer();
    });
    await expect(page.getByTestId("workspace-name")).toHaveText("Early Studio");
    expect(posts).toBe(1);
    expect([...(await db`select timezone from "user" where email = ${email}`)]).toEqual([{ timezone: "America/Chicago" }]);
    const newPassword = "battery-staple-43";
    const leaveEveryWorkspace = () => db`delete from workspace_members where user_id = (select id from "user" where email = ${email})`;

    const changePassword = async (current: string) => {
      await openEarly(page, "/profile");
      await page.getByLabel("Current password").fill(current);
      await page.getByLabel("New password", { exact: true }).fill(newPassword);
      await page.getByLabel("Confirm new password").fill(newPassword);
      return postedByTheBrowser(page, page.getByRole("button", { name: "Change password" }));
    };
    expect(await changePassword("wrong-password-1")).toBe(200);
    await expect(page.getByTestId("form-error")).toHaveText("Your current password is incorrect.");
    expect(await changePassword(PASSWORD)).toBe(303);
    await expect(page.getByText(PASSWORD_CHANGED_MESSAGE)).toBeVisible();

    await openEarly(page, "/profile");
    expect(await postedByTheBrowser(page, page.getByRole("button", { name: "Log out other devices" }))).toBe(200);
    await expect(page.getByText("Signed out of every other device.")).toBeVisible();

    await openEarly(page, "/tracker");
    await page.getByLabel("Account menu").click();
    expect(await postedByTheBrowser(page, page.getByRole("menuitem", { name: "Log out" }))).toBe(303);
    await expect(page).toHaveURL(/\/login$/);
    expect(await session(page)).toHaveLength(0);

    await openEarly(page, "/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(newPassword);
    expect(await postedByTheBrowser(page, page.getByRole("button", { name: "Log in" }))).toBe(303);
    await expect(page).toHaveURL(/\/tracker$/);

    await leaveEveryWorkspace();
    await openEarly(page, "/welcome");
    await page.getByLabel("Workspace name").fill("Second Start");
    expect(await postedByTheBrowser(page, page.getByRole("button", { name: "Create workspace" }))).toBe(303);
    await expect(page.getByTestId("workspace-name")).toHaveText("Second Start");

    await leaveEveryWorkspace();
    await openEarly(page, "/welcome");
    expect(await postedByTheBrowser(page, page.getByRole("button", { name: "Log out" }))).toBe(303);
    await expect(page).toHaveURL(/\/login$/);
    expect(await session(page)).toHaveLength(0);
  });
});

/** A second origin on this machine. It serves `html()` and keeps the headers of every request it got. */
async function otherOrigin(html: () => string) {
  const seen: { method: string; headers: IncomingHttpHeaders }[] = [];
  const server = createServer((req, res) => {
    if (req.url === "/") seen.push({ method: req.method!, headers: req.headers });
    res.setHeader("content-type", "text/html");
    res.end(html());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { port, seen, close: () => new Promise((resolve) => server.close(resolve)) };
}

const attribute = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** The hidden fields that name a server action in the form as the server rendered it, which anyone can copy. */
async function actionFields(form: Locator) {
  // The page's content can arrive after the page's own "loaded" event, and reading the fields waits for nothing.
  await expect(form).toBeVisible();
  const fields = await form.locator('input[type="hidden"]').evaluateAll((inputs) => (inputs as HTMLInputElement[]).map((i) => [i.name, i.value] as const));
  expect(fields.some(([name]) => name.startsWith("$ACTION"))).toBe(true);
  return fields;
}

/** Posts a copy of an app form from another origin and returns the request with the app's status. */
async function postFrom(page: Page, host: string, action: string, fields: (readonly [string, string])[], referrer?: "no-referrer"): Promise<{ request: Request; status: number }> {
  const inputs = fields.map(([name, value]) => `<input type="hidden" name="${attribute(name)}" value="${attribute(value)}">`).join("");
  const meta = referrer ? `<meta name="referrer" content="${referrer}">` : "";
  const site = await otherOrigin(() => `<!doctype html>${meta}<form method="post" enctype="multipart/form-data" action="${action}">${inputs}<button>Win a prize</button></form>`);
  try {
    await page.goto(`http://${host}:${site.port}/`);
    const answer = page.waitForResponse((r) => r.request().method() === "POST");
    await page.getByRole("button", { name: "Win a prize" }).click();
    const response = await answer;
    return { request: response.request(), status: response.status() };
  } finally {
    await site.close();
  }
}

/** A host that is this machine under another site's name: the app answers on one of the two loopback names. */
const otherSite = (baseURL: string) => (new URL(baseURL).hostname === "localhost" ? "127.0.0.1" : "localhost");

// "null" is the Origin of a page that hides its own: the app must refuse it like any other origin that isn't its own.
for (const referrer of [undefined, "no-referrer"] as const) {
  const hidden = referrer ? " that hides its origin" : "";

  test(`another port's page${hidden} can't log out other devices, although the session cookie goes with it`, async ({ page, browser, baseURL, db, account }) => {
    // A second device, so that there is a session to lose: with one, a post that got through would change nothing.
    const otherDevice = await browser.newContext(SIGNED_OUT);
    const other = await otherDevice.newPage();
    await other.goto("/login");
    await logIn(other, account.email);
    await expect(other).toHaveURL(/\/tracker$/);
    const sessions = async () => (await db<{ id: string }[]>`select id from session where user_id = ${account.userId} order by id`).map((s) => s.id);
    const before = await sessions();
    expect(before.length).toBeGreaterThanOrEqual(2);

    await openEarly(page, "/profile");
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Log out other devices" }) });
    const fields = await actionFields(form);
    const { request, status } = await postFrom(page, new URL(baseURL!).hostname, `${baseURL}/profile`, fields, referrer);
    const headers = await request.allHeaders();
    expect(headers.cookie).toContain("session_token");
    expect(headers.origin).toMatch(referrer ? /^null$/ : /^http:\/\/[^/]+:\d+$/);
    expect(headers.origin).not.toBe(baseURL);
    expect(status).toBe(500);
    expect(await sessions()).toEqual(before);
    await otherDevice.close();
  });

  test.describe("signed out", () => {
    test.use(SIGNED_OUT);

    test(`another site's page${hidden} can't log a visitor in`, async ({ page, baseURL, account }) => {
      await openEarly(page, "/login");
      const fields = [...(await actionFields(page.locator("form"))), ["email", account.email], ["password", PASSWORD]] as const;
      const { request, status } = await postFrom(page, otherSite(baseURL!), `${baseURL}/login`, [...fields], referrer);
      expect((await request.allHeaders()).origin).toMatch(referrer ? /^null$/ : new RegExp(`^http://${otherSite(baseURL!)}:\\d+$`));
      expect(status).toBe(500);
      expect(await session(page)).toHaveLength(0);
    });
  });
}

test("another origin learns nothing from a link or a form on an app page", async ({ page, baseURL }) => {
  const site = await otherOrigin(() => "<!doctype html><h1>Elsewhere</h1>");
  const url = `http://${otherSite(baseURL!)}:${site.port}/`;
  try {
    await page.goto("/team");
    await page.evaluate((href) => {
      const link = Object.assign(document.createElement("a"), { href });
      document.body.append(link);
      link.click();
    }, url);
    await expect(page.getByRole("heading", { name: "Elsewhere" })).toBeVisible();
    await page.goto("/team");
    await page.evaluate((action) => {
      const form = Object.assign(document.createElement("form"), { method: "post", action });
      document.body.append(form);
      form.submit();
    }, url);
    await expect(page.getByRole("heading", { name: "Elsewhere" })).toBeVisible();
    expect(site.seen.map((r) => [r.method, r.headers.referer, r.headers.origin])).toEqual([
      ["GET", undefined, undefined],
      ["POST", undefined, "null"],
    ]);
  } finally {
    await site.close();
  }
});
