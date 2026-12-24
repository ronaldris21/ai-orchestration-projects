import { expect, test } from "@playwright/test";
import { PERMISSIONS_POLICY } from "../permissions-policy";

// CLK-204: read-only and signed out. The browser opens each URL, as deploy.spec.ts does. A signed-out request for an
// unknown page redirects to /login, so the 404 is a static file that doesn't exist.
const PATHS = [
  { what: "a page", path: "/login", status: 200 },
  { what: "an API route", path: "/api/health", status: 200 },
  { what: "a 404", path: "/_next/static/clk-204-missing.js", status: 404 },
];

for (const { what, path, status } of PATHS) {
  test(`${what} sends the Permissions-Policy header once`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(status);
    const sent = (await res!.headersArray()).filter((h) => h.name.toLowerCase() === "permissions-policy");
    expect(sent.map((h) => h.value)).toEqual([PERMISSIONS_POLICY]);
  });
}
