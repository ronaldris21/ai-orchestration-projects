// CLK-401: without the page scripts, Create account can't answer (sign-up wraps its action), so the page says so.
// Nothing here signs up: the sentence is what a visitor gets, with everything typed still on the form.
import type { Page } from "@playwright/test";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { PASSWORD, uniqueEmail } from "./helpers";

const SCRIPTS = /\/_next\/static\/.*\.js/;
const SENTENCE = "This page has not finished loading. If nothing happens when you press Create account, reload the page.";

/** Fills in the form, presses Create account and waits for the sentence. Nothing may be sent or lost on the way. */
async function pressesAndIsTold(page: Page) {
  const posts: string[] = [];
  page.on("request", (r) => void (r.method() === "POST" && posts.push(r.url())));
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
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/signup");
  expect(posts).toEqual([]);
  return email;
}

test.describe("signed out", () => {
  test.use(SIGNED_OUT);

  test("when the scripts never arrive, a press is answered with what to do", async ({ page, db }) => {
    await page.route(SCRIPTS, (route) => route.abort());
    const email = await pressesAndIsTold(page);
    expect(await db`select id from "user" where email = ${email}`).toHaveLength(0);
  });

  test.describe("with JavaScript off", () => {
    test.use({ javaScriptEnabled: false });

    test("a press is answered with what to do", async ({ page, db }) => {
      const email = await pressesAndIsTold(page);
      expect(await db`select id from "user" where email = ${email}`).toHaveLength(0);
    });
  });
});
