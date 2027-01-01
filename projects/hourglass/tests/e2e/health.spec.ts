import { expect, test } from "./fixtures/csp";

test("GET /api/health reports the env, the build's git sha and a reachable database", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ status: "ok", env: process.env.E2E_APP_ENV ?? "e2e", db: "ok" });
  expect(body.version).toMatch(/^[0-9a-f]{7,40}$/);
});

test("health says that email is all right, and nothing more about it", async ({ request }) => {
  await expect
    .poll(async () => (await (await request.get("/api/health")).json()).email, { timeout: 15_000 })
    .toBe("ok");
});

test("health says which ways to sign in are on, and names no setting", async ({ request }) => {
  const res = await request.get("/api/health");
  expect((await res.json()).signIn).toEqual({ password: "on", google: "off", emailLink: "off", confirmEmail: "on" });
  expect(await res.text()).not.toMatch(/GOOGLE|EMAIL_/);
});

test("health reports the last tombstone purge", async ({ request }) => {
  let lastDrainedAt: unknown = null;
  await expect
    .poll(
      async () => {
        const body = await (await request.get("/api/health")).json();
        lastDrainedAt = body.tombstonePurge?.lastDrainedAt ?? null;
        return lastDrainedAt;
      },
      { timeout: 10_000, message: "the running server never reported a drained tombstone purge" },
    )
    .not.toBeNull();
  expect(typeof lastDrainedAt).toBe("string");
  const age = Date.now() - new Date(lastDrainedAt as string).getTime();
  expect(age).toBeGreaterThanOrEqual(-2_000);
  expect(age).toBeLessThan(120_000);
});

test("health says that no deleted workspace is waiting too long to be removed", async ({ request }) => {
  await expect.poll(async () => (await (await request.get("/api/health")).json()).workspacePurge, { timeout: 10_000 }).toEqual({ overdue: 0 });
});
