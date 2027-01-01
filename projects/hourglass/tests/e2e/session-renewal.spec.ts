// CLK-480: a visit renews the login for 30 days in the database and in the browser. A test can't move the server's clock,
// so the session's row and the cookie are made older instead.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/account";

const DAY = 24 * 60 * 60;
const nowInSeconds = () => Date.now() / 1000;
const isRenewal = (url: string) => new URL(url).pathname === "/api/session/renew";

async function sessionCookie(page: Page) {
  const cookie = (await page.context().cookies()).find((c) => c.name.endsWith("session_token"));
  if (!cookie) throw new Error("the browser has no session cookie");
  return cookie;
}

function renewals(page: Page) {
  const sent: string[] = [];
  page.on("request", (r) => void (isRenewal(r.url()) && sent.push(r.method())));
  return sent;
}

/** Opens each page and waits until it is quiet, so a request it would send has been sent. */
async function visit(page: Page, paths: string[]) {
  for (const path of paths) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
}

test("a visit gives an older login 30 more days, once, and keeps the cookie's value and flags", async ({ page, db, workspace }) => {
  const login = await sessionCookie(page);
  await db`update session set expires_at = now() + interval '28 days' where user_id = ${workspace.userId}`;
  await page.context().addCookies([{ ...login, expires: nowInSeconds() + 2 * DAY }]);
  const sent = renewals(page);

  const answer = page.waitForResponse((r) => isRenewal(r.url()));
  await page.goto("/reports");
  expect((await answer).status()).toBe(200);
  await expect.poll(async () => ((await sessionCookie(page)).expires - nowInSeconds()) / DAY).toBeGreaterThan(29.9);

  const renewed = await sessionCookie(page);
  expect({ ...renewed, expires: 0 }).toEqual({ ...login, expires: 0 });
  // This browser's own session: the worker's account can have others, from tests that log in again.
  const token = decodeURIComponent(renewed.value).split(".")[0]!;
  const [row] = await db<{ expires_at: Date }[]>`select expires_at from session where token = ${token}`;
  expect(Math.abs(row!.expires_at.getTime() / 1000 - renewed.expires), "the same end in both places").toBeLessThan(10);

  await visit(page, ["/tracker", "/reports", "/tags"]);
  expect(sent).toEqual(["POST"]);
});

test("a fresh login sends no renewal", async ({ page, db, workspace }) => {
  await db`update session set expires_at = now() + interval '30 days' where user_id = ${workspace.userId}`;
  const sent = renewals(page);
  await visit(page, ["/tracker", "/reports", "/tags"]);
  expect(sent).toEqual([]);
});
