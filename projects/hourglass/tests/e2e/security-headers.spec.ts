import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, SIGNED_OUT, test } from "./fixtures/account";

// CLK-84: every response refuses framing and sniffing, pins the Referrer-Policy and doesn't name the framework.
// No script-src here: the script CSP is CLK-97.
const SECURITY_HEADERS = {
  "content-security-policy": "frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

function expectSecurityHeaders(headers: Record<string, string>) {
  expect(headers).toMatchObject(SECURITY_HEADERS);
  expect(headers["x-powered-by"]).toBeUndefined();
}

test.describe("signed out", () => {
  test.use(SIGNED_OUT);

  test("a public page sends the security headers and no X-Powered-By", async ({ request }) => {
    const res = await request.get("/login");
    expect(res.status()).toBe(200);
    expectSecurityHeaders(res.headers());
  });

  test("a non-page route sends them too", async ({ request }) => {
    const res = await request.get("/api/health");
    expectSecurityHeaders(res.headers());
  });
});

test("an authenticated page sends the security headers and no X-Powered-By", async ({ page }) => {
  const res = await page.goto("/team");
  expect(res?.status()).toBe(200);
  expectSecurityHeaders(await res!.allHeaders());
});

test("another origin can't show the app in an iframe", async ({ page, baseURL }) => {
  const framer = createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><iframe id="victim" src="${baseURL}/team" width="600" height="400"></iframe>`);
  });
  await new Promise<void>((resolve) => framer.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = framer.address() as AddressInfo;
    await page.goto(`http://127.0.0.1:${port}/`);
    const framed = (await page.locator("#victim").elementHandle().then((h) => h?.contentFrame())) ?? undefined;
    expect(framed).toBeDefined();
    await expect.poll(() => framed!.url(), { message: "the iframe navigates" }).not.toBe("about:blank");
    expect(framed!.url()).not.toContain(baseURL!);
    await expect(page.frameLocator("#victim").getByRole("heading", { level: 1 })).toHaveCount(0);
  } finally {
    await new Promise((resolve) => framer.close(resolve));
  }
});
