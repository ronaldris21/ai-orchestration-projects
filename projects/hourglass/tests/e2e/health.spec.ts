import { expect, test } from "./fixtures/csp";

test("GET /api/health reports the env, the build's git sha and a reachable database", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ status: "ok", env: process.env.E2E_APP_ENV ?? "e2e", db: "ok" });
  expect(body.version).toMatch(/^[0-9a-f]{7,40}$/);
});

test("health reports the email worker: the mailbox, and a round that finished", async ({ request }) => {
  await expect
    .poll(async () => (await (await request.get("/api/health")).json()).email, { timeout: 15_000 })
    .toMatchObject({ transport: "mailbox", failedLastDay: 0, lastTickAt: expect.any(String) });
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
