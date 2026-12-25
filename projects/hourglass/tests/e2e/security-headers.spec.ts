import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { parseCsp } from "../../src/lib/csp";
import { PERMISSIONS_POLICY } from "../permissions-policy";
import { expect, SIGNED_OUT, test } from "./fixtures/account";

// CLK-84: every response refuses framing and sniffing, pins the Referrer-Policy and doesn't name the framework.
// CLK-97: the proxy's script CSP replaces CLK-84's header under enforce, so framing stays refused through it.
const SECURITY_HEADERS = {
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  // CLK-374: not "no-referrer", which makes the browser post a form with "Origin: null" and Next refuse the action.
  "referrer-policy": "same-origin",
  "permissions-policy": PERMISSIONS_POLICY,
};

function expectSecurityHeaders(headers: Record<string, string>) {
  expect(headers).toMatchObject(SECURITY_HEADERS);
  const csp = parseCsp(headers["content-security-policy"] ?? "");
  expect(headers["content-security-policy"], "exactly one CSP value").not.toContain(", ");
  expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
  expect(csp.get("script-src")?.some((source) => source.startsWith("'nonce-"))).toBe(true);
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

  test("the proxy's redirects, 404s, static files and the paths it skips send the headers (CLK-204, CLK-106)", async ({ request }) => {
    const login = await (await request.get("/login")).text();
    const chunk = /\/_next\/static\/[^"\\]+\.js/.exec(login)?.[0];
    expect(chunk, "the login page links a static chunk").toBeDefined();
    const responses = [
      // Next drops headers() on the next.config redirects() (only /reports), so only the proxy's redirect is here.
      { path: "/tracker", status: 307 },
      { path: chunk!, status: 200 },
      { path: "/_next/static/missing.js", status: 404 },
      { path: "/icon.svg", status: 200 },
      { path: "/api/csp-report", status: 405 },
    ];
    for (const { path, status } of responses) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(status);
      // CLK-106: all of them, not only CLK-204's. The script nonce is for pages the proxy renders, not for these.
      expect(res.headers(), path).toMatchObject(SECURITY_HEADERS);
      expect(parseCsp(res.headers()["content-security-policy"] ?? "").get("frame-ancestors"), path).toEqual(["'none'"]);
      expect(res.headers()["x-powered-by"], path).toBeUndefined();
    }
  });

  test("a dynamic segment that ends in an extension still goes through the proxy and gets the nonce CSP", async ({ request }) => {
    const res = await request.get("/invite/x.png", { maxRedirects: 0 });
    const csp = parseCsp(res.headers()["content-security-policy"] ?? "");
    expect(csp.get("script-src")?.some((source) => source.startsWith("'nonce-"))).toBe(true);
  });

  test("the CSP report endpoint takes reports without a redirect, and only CLK-84's header", async ({ request }) => {
    expect((await request.get("/api/csp-report")).status()).toBe(405);
    const res = await request.post("/api/csp-report", {
      headers: { "content-type": "application/csp-report" },
      data: JSON.stringify({ "csp-report": { "document-uri": "http://localhost/login", "effective-directive": "script-src-elem", "blocked-uri": "inline", disposition: "enforce" } }),
    });
    expect(res.status()).toBe(204);
    expect(parseCsp(res.headers()["content-security-policy"] ?? "").has("script-src")).toBe(false);
  });
});

test("an authenticated page sends the security headers and no X-Powered-By", async ({ page }) => {
  const res = await page.goto("/team");
  expect(res?.status()).toBe(200);
  expectSecurityHeaders(await res!.allHeaders());
});

test("the app's own 404 page sends the security headers", async ({ page }) => {
  const res = await page.goto("/clk-204-missing");
  expect(res?.status()).toBe(404);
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
