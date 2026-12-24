import type { Page } from "@playwright/test";
import { parseCsp } from "../../src/lib/csp";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { test as plain } from "./fixtures/csp";

// CLK-97: the e2e server enforces the script CSP (HOURGLASS_CSP=enforce from scripts/lib/e2e-server.ts, in CI and on the release gate).

const NONCE_SOURCE = /'nonce-([A-Za-z0-9+/_-]+={0,2})'/;

function headerNonce(headers: Record<string, string>): string {
  const policy = headers["content-security-policy"];
  expect(policy, "a Content-Security-Policy header").toBeDefined();
  const nonce = parseCsp(policy!).get("script-src")?.join(" ").match(NONCE_SOURCE)?.[1];
  expect(nonce, "a nonce in script-src").toBeDefined();
  return nonce!;
}

function scriptTags(html: string): string[] {
  return html.match(/<script\b[^>]*>/g) ?? [];
}

async function render(res: { headers(): Record<string, string>; text(): Promise<string> }) {
  const nonce = headerNonce(res.headers());
  const html = await res.text();
  const tags = scriptTags(html);
  expect(tags.length, "script tags in the HTML").toBeGreaterThanOrEqual(2);
  for (const tag of tags) expect(tag, "every script carries the response nonce").toContain(`nonce="${nonce}"`);
  // Base UI's CSPProvider puts the response nonce on the <style> tags it renders. style-src isn't part of this policy, so a
  // style tag may have no nonce; one that carries a nonce must carry this response's. Vacuous until a Base UI component renders one.
  for (const tag of (html.match(/<style\b[^>]*>/g) ?? []).filter((t) => /\bnonce=/.test(t))) expect(tag, "a style tag's nonce is the response nonce").toContain(`nonce="${nonce}"`);
  return nonce;
}

const INLINE_BLOCKED = /"directive":"script-src-elem","blocked":"inline","disposition":"enforce"/;

async function injectIntoLogin(page: Page) {
  await page.route(/\/login$/, async (route) => {
    const res = await route.fetch();
    const nonce = headerNonce(res.headers());
    const body = (await res.text()).replace(
      "</body>",
      `<script>window.__pwned=1</script><script nonce="${nonce}">window.__nonced=1</script></body>`,
    );
    await route.fulfill({ response: res, body });
  });
}

test.describe("signed out", () => {
  test.use(SIGNED_OUT);

  test("each render gets a fresh nonce that all its scripts carry: login twice", async ({ request }) => {
    const first = await render(await request.get("/login"));
    const second = await render(await request.get("/login"));
    expect(second).not.toBe(first);
  });

  test("client-sent nonce headers are ignored", async ({ request }) => {
    const sent = "AAAAAAAAAAAAAAAAAAAAAA==";
    const res = await request.get("/login", {
      headers: { "x-nonce": sent, "content-security-policy": `script-src 'nonce-${sent}'` },
    });
    expect(await render(res)).not.toBe(sent);
  });

  test.describe("injected markup", () => {
    test.use({ allowCsp: [INLINE_BLOCKED] });

    test("an inline script without the nonce is blocked and the page still hydrates", async ({ page }) => {
      const violations: string[] = [];
      page.on("console", (msg) => {
        if (msg.text().startsWith("[csp-violation]")) violations.push(msg.text());
      });
      await injectIntoLogin(page);
      await page.goto("/login");
      await expect.poll(() => page.evaluate(() => (window as unknown as { __nonced?: number }).__nonced)).toBe(1);
      expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
      await expect
        .poll(() => page.locator("form").evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactFiber$"))), {
          message: "the login form hydrated",
        })
        .toBe(true);
      expect(violations).toHaveLength(1);
      expect(violations[0]).toMatch(INLINE_BLOCKED);
    });
  });
});

test("each render gets a fresh nonce that all its scripts carry: a signed-in page and the not-found page", async ({ page }) => {
  const tracker = await render(await page.request.get("/tracker"));
  const missing = await render(await page.request.get("/no-such-page"));
  expect(missing).not.toBe(tracker);
});

plain.describe("the collector", () => {
  plain.fail();

  plain("fails a test that triggers a violation", async ({ page }) => {
    await injectIntoLogin(page);
    const reported = page.waitForEvent("console", (msg) => msg.text().startsWith("[csp-violation]"));
    await page.goto("/login");
    await reported;
  });

  plain("fails a test that triggers a violation in a context it made with browser.newContext()", async ({ browser, baseURL }) => {
    const other = await browser.newContext({ baseURL });
    const page = await other.newPage();
    await injectIntoLogin(page);
    const reported = page.waitForEvent("console", (msg) => msg.text().startsWith("[csp-violation]"));
    await page.goto("/login");
    await reported;
    await other.close();
  });
});
