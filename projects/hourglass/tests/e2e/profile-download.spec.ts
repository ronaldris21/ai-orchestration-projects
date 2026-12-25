// CLK-405: "Download my time entries" on the Profile page. Entries sit at fixed UTC instants, so nothing here depends on
// the time of day the run happens.
import { readFile } from "node:fs/promises";
import type { Page, Request } from "@playwright/test";
import type postgres from "postgres";
import { expect, SIGNED_OUT, test } from "./fixtures/account";

test.use({ timezoneId: "UTC" });
// The server makes one file at a time, whoever asks, so these tests must not press the button side by side.
test.describe.configure({ mode: "default" });

const HEADER = "Date,Start,End,Client,Project,Description,Tags,Billable,Duration (h:mm:ss),Duration (decimal hours)";
const NAME = "Download my time entries";

async function addEntry(db: postgres.Sql, workspaceId: string, userId: string, description: string, day: string) {
  await db`insert into time_entries (workspace_id, user_id, description, started_at, ended_at, duration_seconds)
    values (${workspaceId}, ${userId}, ${description}, ${new Date(`${day}T09:00:00Z`)}, ${new Date(`${day}T10:00:00Z`)}, 3600)`;
}

const lines = (text: string) => text.replace(/^\uFEFF/, "").split("\r\n").slice(0, -1);
const row = (day: string, description: string) => `${day},${day} 09:00,${day} 10:00,,,${description},,No,1:00:00,1.000000`;

const isAction = (request: Request) => request.method() === "POST" && "next-action" in request.headers();

/** Runs `ask` and reads the file the browser saves. */
async function saved(page: Page, ask: () => Promise<unknown>) {
  const [download] = await Promise.all([page.waitForEvent("download"), ask()]);
  return { name: download.suggestedFilename(), lines: lines(await readFile(await download.path(), "utf8")) };
}

test("download: the file holds only the caller's own time in the current workspace, for every role", async ({ page, db, workspace, addMember }) => {
  const teammate = await addMember("Terry Teammate");
  const [other] = await db<{ id: string }[]>`insert into workspaces (name) values (${`Other ${workspace.id.slice(0, 8)}`}) returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'member')`;
  await addEntry(db, workspace.id, workspace.userId, "My own work", "2026-11-03");
  await addEntry(db, workspace.id, workspace.userId, "=1+1", "2026-11-02");
  await addEntry(db, workspace.id, teammate.userId, "Teammate's work", "2026-11-03");
  await addEntry(db, other!.id, workspace.userId, "Second workspace work", "2026-11-03");
  await db`insert into time_entries (workspace_id, user_id, description, started_at) values (${workspace.id}, ${workspace.userId}, 'Still running', now())`;
  const mine = [HEADER, row("2026-11-03", "My own work"), row("2026-11-02", "'=1+1")];

  await page.goto("/profile");
  await page.waitForLoadState("networkidle"); // hydrated, so the button is heard
  const button = page.getByRole("button", { name: NAME });
  const file = await saved(page, () => button.click());
  expect(file.name).toMatch(/^hourglass-my-time-entries-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(file.lines).toEqual(mine);
  await expect(page).toHaveURL(/\/profile$/);

  // By keyboard: Tab from the button before it reaches it, and Enter downloads.
  await page.getByRole("button", { name: "Log out other devices" }).focus();
  await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  expect((await saved(page, () => page.keyboard.press("Enter"))).lines).toEqual(mine);

  // Nothing in the request says whose rows these are: ids written into what the browser sends change nothing.
  await page.route("**/profile", (route) =>
    isAction(route.request()) ? route.continue({ postData: JSON.stringify([{ userId: teammate.userId, workspaceId: other!.id }]) }) : route.continue(),
  );
  expect((await saved(page, () => button.click())).lines).toEqual(mine);
  await page.unroute("**/profile");

  for (const role of ["admin", "member"]) {
    await db`update workspace_members set role = ${role} where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
    expect((await saved(page, () => button.click())).lines, role).toEqual(mine);
  }

  await db`update session set active_workspace_id = ${other!.id} where user_id = ${workspace.userId}`;
  expect((await saved(page, () => button.click())).lines).toEqual([HEADER, row("2026-11-03", "Second workspace work")]);
});

test("download: with no time the file is the header row only", async ({ page }) => {
  await page.goto("/profile");
  await page.waitForLoadState("networkidle");
  expect((await saved(page, () => page.getByRole("button", { name: NAME }).click())).lines).toEqual([HEADER]);
});

test("download: a signed-out visitor gets no file, even replaying the request the button sends", async ({ page, db, workspace, browser }) => {
  await addEntry(db, workspace.id, workspace.userId, "Private work", "2026-11-03");
  await page.goto("/profile");
  await page.waitForLoadState("networkidle");
  const button = page.getByRole("button", { name: NAME });
  const [sent, file] = await Promise.all([page.waitForRequest(isAction), saved(page, () => button.click())]);
  expect(file.lines).toHaveLength(2);

  const headers = await sent.allHeaders();
  delete headers["cookie"];
  const replay = { headers, data: sent.postData()!, maxRedirects: 0 };
  const session = (await page.context().cookies()).find((c) => c.name.endsWith("session_token"))!;
  const stranger = await browser.newContext(SIGNED_OUT);
  // The same request with the session is answered with the file, so a replay is a real attempt.
  expect(await (await page.request.post(sent.url(), replay)).text()).toContain("Private work");
  for (const cookie of [null, "forged"]) {
    if (cookie) await stranger.addCookies([{ ...session, value: cookie }]);
    const res = await stranger.request.post(sent.url(), replay);
    expect(`${res.headers()["location"] ?? ""} ${res.headers()["x-action-redirect"] ?? ""}`).toContain("/login");
    expect(await res.text()).not.toContain("Private work");
  }
  await stranger.close();

  // A session that ended since the page loaded: no file. The server no longer knows it, so it sends the page to sign in.
  let downloads = 0;
  page.on("download", () => (downloads += 1));
  await page.context().addCookies([{ ...session, value: "forged" }]);
  await button.click();
  await expect(page).toHaveURL(/\/login/);
  expect(downloads).toBe(0);

  // With no cookie at all the request never reaches the action: the card says how to come back.
  await page.context().addCookies([session]);
  await page.goto("/profile");
  await page.waitForLoadState("networkidle");
  await page.context().clearCookies();
  await button.click();
  await expect(page.getByTestId("form-error")).toHaveText("Couldn't download your time entries: you are signed out. Log in in a new tab, then try again.");
  await expect(page.getByRole("link", { name: "Log in in a new tab" })).toHaveAttribute("href", "/login?next=%2Fprofile");
  expect(downloads).toBe(0);
});

test("download: past 50,000 entries the page says so and saves nothing", async ({ page, db, workspace }) => {
  await db`insert into time_entries (workspace_id, user_id, started_at, ended_at, duration_seconds)
    select ${workspace.id}, ${workspace.userId}, t, t + interval '1 minute', 60
    from generate_series(1, 50001) n, lateral (select timestamptz '2020-01-01Z' + n * interval '5 minutes' as t) at`;
  try {
    await page.goto("/profile");
    await page.waitForLoadState("networkidle");
    let downloads = 0;
    page.on("download", () => (downloads += 1));
    await page.getByRole("button", { name: NAME }).click();
    await expect(page.getByTestId("form-error")).toHaveText(
      "You have 50,001 time entries and one file holds up to 50,000. Export them in shorter date ranges from Reports, Detailed.",
    );
    expect(downloads).toBe(0);
  } finally {
    await db`delete from time_entries where workspace_id = ${workspace.id}`;
  }
});

test("download: a wait shows on the button, and a failure is said with what was typed still there", async ({ page }) => {
  await page.goto("/profile");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Name", { exact: true }).fill("Typed, not saved");
  const button = page.getByRole("button", { name: NAME });
  const error = page.getByTestId("form-error");

  let requests = 0;
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/profile", async (route) => {
    if (!isAction(route.request())) return route.continue();
    requests += 1;
    await held;
    await route.fulfill({ status: 500, contentType: "text/plain", body: "boom" });
  });
  await button.click();
  await expect(button).toHaveAttribute("aria-busy", "true");
  await button.click({ force: true });
  answer();
  await expect(error).toHaveText("Couldn't download your time entries: something went wrong on the server. Try again, or reload the page.");
  await expect(button).not.toHaveAttribute("aria-busy");
  expect(requests).toBe(1);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Typed, not saved");

  // The next try clears the message.
  await page.unroute("**/profile");
  await saved(page, () => button.click());
  await expect(error).toHaveCount(0);
});

for (const width of [320, 375]) {
  test(`download: the button fits a ${width}px phone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await page.goto("/profile");
    const button = page.getByRole("button", { name: NAME });
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const [box, card] = await Promise.all([button.boundingBox(), page.getByRole("form", { name: "Your data" }).boundingBox()]);
    expect(box!.x + box!.width).toBeLessThanOrEqual(card!.x + card!.width);
    expect(box!.height, "one line of text").toBeLessThanOrEqual(40);
  });
}
