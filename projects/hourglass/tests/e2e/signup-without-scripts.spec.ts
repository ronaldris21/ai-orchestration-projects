// CLK-401: without the page scripts, Create account can't answer (sign-up wraps its action), so the page says so.
// Nothing here signs up: the sentence is what a visitor gets, with everything typed still on the form.
import type { Page, Request } from "@playwright/test";
import type postgres from "postgres";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { PASSWORD, uniqueEmail } from "./helpers";

type Sql = postgres.Sql;

const SCRIPTS = /\/_next\/static\/.*\.js/;
const SENTENCE = "This page has not finished loading. If nothing happens when you press Create account, reload the page.";

/** Fills in the form, presses Create account and waits for the sentence. Nothing may be sent or lost on the way. */
async function pressesAndIsTold(page: Page, db: Sql) {
  const requests: Request[] = [];
  page.on("request", (r) => void requests.push(r));
  // Not "load": aborted scripts are no reason to wait, and the sentence is timed from when the form is drawn.
  await page.goto("/signup", { waitUntil: "domcontentloaded" });
  const notice = page.getByTestId("late-scripts");
  await expect(notice).toHaveCount(1);
  await expect(notice, "a page that may still load says nothing at first").toBeHidden();

  const email = uniqueEmail("no-scripts");
  const typed = [
    ["Your name", "Nia NoScripts"],
    ["Email", email],
    ["Password", PASSWORD],
    ["Workspace name", "No Scripts Studio"],
  ] as const;
  for (const [label, value] of typed) await page.getByLabel(label).fill(value);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(notice).toHaveText(SENTENCE);
  for (const [label, value] of typed) await expect(page.getByLabel(label)).toHaveValue(value);
  expect(page.url()).toMatch(/\/signup$/);
  // With JavaScript off the browser reports one refusal to the CSP route: the form's placeholder `javascript:` address.
  expect(requests.filter((r) => r.method() === "POST" && new URL(r.url()).pathname !== "/api/csp-report").map((r) => r.url())).toEqual([]);
  const sent = requests.map((r) => `${r.url()} ${r.postData() ?? ""}`).join("\n");
  for (const value of [email, encodeURIComponent(email), PASSWORD]) expect(sent).not.toContain(value);
  expect(await db`select id from "user" where email = ${email}`).toHaveLength(0);
}

test.describe("signed out", () => {
  test.use(SIGNED_OUT);

  test("when the scripts never arrive, a press is answered with what to do", async ({ page, db }) => {
    await page.route(SCRIPTS, (route) => route.abort());
    await pressesAndIsTold(page, db);
  });

  test.describe("with JavaScript off", () => {
    test.use({ javaScriptEnabled: false });

    test("a press is answered with what to do", async ({ page, db }) => {
      await pressesAndIsTold(page, db);
    });
  });
});
