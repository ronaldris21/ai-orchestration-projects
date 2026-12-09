import { expect, test } from "@playwright/test";

test("GET /api/health reports the env, the build's git sha and a reachable database", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ status: "ok", env: process.env.E2E_APP_ENV ?? "e2e", db: "ok" });
  expect(body.version).toMatch(/^[0-9a-f]{7,40}$/);
});
